import type { BridgeEnvelope, BridgeErrorCode } from "@t3tools/yoyo-link/bridge";
import type { ModelRoute } from "@t3tools/yoyo-link/models";
import type { BridgeOperation } from "@t3tools/yoyo-link/operations";
import type * as Schema from "effect/Schema";
import { retryInstruction } from "@t3tools/yoyo-link/retry";

import { service } from "./fixtures";
import { auditFixture, modelsFixture, retryFixture } from "./moduleFixtures";
import { envelope, type Request } from "./sessionHarness";

type Module = "audit" | "retry" | "models";
type Operation = BridgeOperation["operation"];
type Body = {
  instanceId: string;
  operationId: string;
  action: string;
  target: { checkoutId: string; threadId: string | null };
  expected: string;
  params: {
    sessionId?: string;
    snapshotId?: string;
    label?: string;
    name?: string;
    routes?: ReadonlyArray<ModelRoute>;
  };
};

export const moduleJournal = (instance: () => string = () => service.instanceId) => {
  const data = {
    audit: structuredClone(auditFixture),
    retry: structuredClone(retryFixture),
    models: structuredClone(modelsFixture),
  };
  const revisions = { audit: "audit-1", retry: "retry-1", models: "models-1" };
  const posts: Body[] = [];
  const effects: Body[] = [];
  const reads: Request[] = [];
  const records = new Map<string, { module: Module; body: Body; operation: Operation }>();
  const expired = new Set<string>();
  const controls = {
    beforePost: (_body: Body): void => {},
    afterPost: (_body: Body, response: Response): Response | Promise<Response> => response,
    afterRead: (_request: Request, response: Response): Response | Promise<Response> => response,
    pending: false,
    unreadableOperation: false,
    result: (_body: Body, value: Schema.Json): Schema.Json => value,
    facts: (body: { catalog?: unknown; runs?: unknown }): BridgeEnvelope["data"] => ({
      catalog: body.catalog === undefined ? null : { expiresInSeconds: 300 },
      runs: body.runs === undefined ? null : { expiresInSeconds: 60 },
    }),
  };
  const refuse = (code: BridgeErrorCode, status = 409) =>
    envelope(instance(), null, { status: "conflict", error: { code, message: code } }, status);
  const answer = ({ operation, module }: { operation: Operation; module: Module }) =>
    envelope(
      instance(),
      { operation },
      {
        status:
          operation.state === "pending"
            ? "pending"
            : operation.state === "refused"
              ? "conflict"
              : "ok",
        revision: revisions[module],
      },
      operation.state === "refused" ? 409 : 200,
    );

  const finish = (id: string) => {
    const record = records.get(id);
    if (!record || record.operation.state !== "pending") throw new Error("No pending operation");
    const { body, module } = record;
    if (body.expected !== revisions[module]) {
      record.operation = {
        ...record.operation,
        state: "refused",
        error: { code: "state_changed", message: "Revision changed" },
      };
      return;
    }
    const { name, routes } = body.params;
    if (body.action === "combo.save" && name !== undefined && routes !== undefined) {
      const combos = data.retry.combos.filter((combo) => combo.name !== name);
      if (combos.length >= 20) {
        record.operation = {
          ...record.operation,
          state: "refused",
          error: { code: "owner_refused", message: "At most twenty combinations" },
        };
        return;
      }
      data.retry = { ...data.retry, combos: [...combos, { name, routes }] };
    }
    if (body.action === "snapshot.rename" && body.params.label !== undefined) {
      const { label, snapshotId } = body.params;
      data.retry = {
        ...data.retry,
        snapshots: data.retry.snapshots.map((snapshot) =>
          snapshot.snapshotId === snapshotId ? { ...snapshot, label } : snapshot,
        ),
      };
    }
    effects.push(body);
    revisions[module] += "+";
    let result: Schema.Json = { revision: revisions[module] };
    if (body.action === "session.plan") {
      const template = retryFixture.sessions[0]!;
      const sessionId = `planned-${effects.length}`;
      data.retry = {
        ...data.retry,
        sessions: [
          ...data.retry.sessions,
          {
            ...template,
            sessionId,
            outcome: null,
            candidates: template.candidates.map((candidate) => ({
              ...candidate,
              status: "pending",
            })),
          },
        ],
      };
      result = {
        sessionId,
        snapshotId: body.params.snapshotId ?? "automatic-moment",
        instruction: {
          kind: "compose",
          threadId: body.target.threadId,
          link: null,
          text: retryInstruction(sessionId),
        },
      };
    }
    record.operation = {
      ...record.operation,
      state: "completed",
      result: controls.result(body, result),
    };
  };

  const respond = (request: Request) => {
    const { path, method, init, url } = request;
    if (method === "GET" && path.startsWith("/v1/operations/")) {
      reads.push(request);
      if (controls.unreadableOperation) return envelope(instance(), { operation: null });
      const id = decodeURIComponent(path.slice("/v1/operations/".length));
      const record = records.get(id);
      return record ? answer(record) : refuse("unknown_operation", 404);
    }
    if (method === "POST" && path === "/v1/contexts") {
      const facts = controls.facts(JSON.parse(String(init.body)));
      if (facts !== null) return envelope(instance(), facts);
      return refuse("facts_expired");
    }
    for (const module of ["audit", "retry", "models"] as const) {
      if (method === "GET" && path === `/v1/${module}`) {
        reads.push(request);
        const query = new URL(url).searchParams;
        const value =
          module === "audit" && !query.has("checkoutId")
            ? { ...data.audit, sessions: [], selected: null }
            : module === "models" && !query.has("threadId")
              ? { ...data.models, scope: { threadId: null, threadScope: null, role: "none" } }
              : module === "audit"
                ? { ...data.audit, rules: { ...data.audit.rules, digest: revisions.audit } }
                : data[module];
        return controls.afterRead(
          request,
          envelope(instance(), value, { revision: revisions[module] }),
        );
      }
      if (method !== "POST" || path !== `/v1/${module}/action`) continue;
      const body: Body = JSON.parse(String(init.body));
      posts.push(body);
      controls.beforePost(body);
      const record = records.get(body.operationId);
      if (
        body.instanceId !== instance() ||
        expired.has(body.operationId) ||
        (record && record.body.instanceId !== instance())
      )
        return refuse("operation_expired");
      if (record) {
        return controls.afterPost(
          body,
          JSON.stringify(record.body) === JSON.stringify(body)
            ? answer(record)
            : refuse("operation_conflict"),
        );
      }
      const operation: Operation = {
        operationId: body.operationId,
        module,
        action: body.action,
        state: "pending",
        result: null,
        error: null,
        leftovers: [],
        offers: [],
      };
      records.set(body.operationId, { module, body, operation });
      if (!controls.pending) finish(body.operationId);
      return controls.afterPost(body, answer(records.get(body.operationId)!));
    }
    return undefined;
  };
  const expire = (id: string) => {
    records.delete(id);
    expired.add(id);
  };
  return { data, revisions, posts, effects, reads, controls, finish, expire, respond };
};
