import type { BridgeErrorCode } from "@t3tools/yoyo-link/bridge";
import type { CheckoutNames, YoyoContexts } from "@t3tools/yoyo-link/companion";

import type { BridgeGroups, SettlePreview } from "@t3tools/yoyo-link/groups";
import type { BridgeHub } from "@t3tools/yoyo-link/hub";
import { hubOf } from "./businessFixtures";
import { moduleJournal } from "./moduleJournal";
import { service } from "./fixtures";
import { envelope, type Request } from "./sessionHarness";

interface Action {
  version: number;
  instanceId: string;
  action: string;
  target: Record<string, string>;
  params?: { text?: string; option?: number; choose?: number; branch?: string; stream?: string };
  expected?: string;
  confirmation?: string;
}

export interface ListedCheckout {
  readonly checkoutId: string;
  readonly path: string;
  /** The last part of its real path, if `path` is a link. */
  readonly name?: string;
  readonly branch?: string;
  readonly repositoryId?: string;
  /** The name of its repository. */
  readonly repository?: string;
  /** The IDs of the T3 projects in it. */
  readonly projects?: ReadonlyArray<string>;
}

export const fakeBusinessBridge = (initial: BridgeHub = hubOf()) => {
  const state = {
    hub: initial,
    groups: { groups: [], focus: null, problems: [] } as BridgeGroups,
    hubNext: null as BridgeHub | null,
    groupsNext: null as BridgeGroups | null,
    failNextPage: false,
    instanceId: service.instanceId,
    /** With these a conversation is listed where it was registered last, and not in a fixed place. */
    checkouts: null as ReadonlyArray<ListedCheckout> | null,
  };
  const nameOf = ({ name, path }: ListedCheckout) => name ?? path.slice(path.lastIndexOf("/") + 1);
  const holds = ({ path }: ListedCheckout, folder: string) => `${folder}/`.startsWith(`${path}/`);
  /** What the companion says about a folder: the deepest checkout around it. */
  const placeOf = (folder: string): CheckoutNames | null => {
    const [real] = (state.checkouts ?? [])
      .filter((checkout) => holds(checkout, folder))
      .toSorted((left, right) => right.path.length - left.path.length);
    if (real === undefined) return null;
    const { repository = "Sample", branch = null } = real;
    return { repository, checkout: nameOf(real), branch };
  };
  const folders = new Map<string, string>();
  const register = (threads: YoyoContexts["threads"]) => {
    for (const { threadId, checkout } of threads) folders.set(threadId, checkout);
  };
  const listed = (checkouts: ReadonlyArray<ListedCheckout>) => {
    return checkouts.map((checkout) => ({
      checkoutId: checkout.checkoutId,
      name: nameOf(checkout),
      branch: checkout.branch ?? null,
      projects: (checkout.projects ?? []).map((projectId) => ({ projectId, title: null })),
      threads: [...folders].flatMap(([threadId, folder]) =>
        holds(checkout, folder) ? [threadId] : [],
      ),
    }));
  };
  const journal = moduleJournal(() => state.instanceId);
  const previews = new Map<string, SettlePreview>();
  const cleanupRefusals = new Map<string, string>();
  const actions: Action[] = [];
  const instructions: Array<{ threadId: string | null; text: string }> = [];
  const confirmations = new Map<string, string>();
  const hooks = {
    afterAction: (_action: Action, response: Response): Response | Promise<Response> => response,
  };
  let nextConfirmation = 0;
  const expire = () => confirmations.clear();
  const ok = (data: Parameters<typeof envelope>[1]) => envelope(state.instanceId, data);
  const refuse = (code: BridgeErrorCode, data: Parameters<typeof envelope>[1] = null) =>
    envelope(
      state.instanceId,
      data,
      {
        status:
          code === "busy"
            ? "busy"
            : code === "invalid_request" || code === "unknown_target"
              ? "error"
              : "conflict",
        error: { code, message: code },
      },
      code === "busy"
        ? 503
        : code === "invalid_request"
          ? 400
          : code === "unknown_target"
            ? 404
            : 409,
    );
  const binding = (
    request: Request,
    call: Action,
    action: string,
    expected: string,
    stateKey: unknown,
  ) =>
    JSON.stringify([
      request.init.headers,
      state.instanceId,
      action,
      call.target,
      call.params,
      expected,
      stateKey,
    ]);
  const prepare = (key: string, expected: string, preview: Parameters<typeof envelope>[1]) => {
    const id = `confirmation-${++nextConfirmation}`;
    confirmations.set(id, key);
    return ok({ confirmation: { id, expiresInSeconds: 60 }, expected, preview });
  };
  const consume = (call: Action, key: string) => {
    if (!call.confirmation || confirmations.get(call.confirmation) !== key) return false;
    confirmations.delete(call.confirmation);
    return true;
  };
  const compose = (
    threadId: string | null,
    text: string,
    completion: Parameters<typeof envelope>[1],
  ) => {
    instructions.push({ threadId, text });
    return ok({ instruction: { kind: "compose", threadId, text, link: null }, completion });
  };

  const hubAction = (request: Request, call: Action) => {
    const { registration, active, queue, requests } = state.hub;
    if (registration.status !== "active") return refuse("unknown_target");
    if (call.params === undefined) return refuse("invalid_request");
    if (call.action === "request.instruction") {
      if (Object.keys(call.target).length || call.expected !== undefined || !call.params.text)
        return refuse("invalid_request");
      return compose(registration.threadId, `Kerrigan — New request: ${call.params.text}`, {
        module: "hub",
        version: null,
        expects: "request_created",
      });
    }
    const number = (version: string) => version.split(":")[0];
    const item = [active, ...queue].find(
      (row) => row && call.target.item && number(row.version) === number(call.target.item),
    );
    const followUp = requests.find(
      (row) => call.target.request && number(row.version) === number(call.target.request),
    );
    const row = item ?? followUp;
    if (
      !row ||
      row.version !== call.expected ||
      row.version !== (call.target.item ?? call.target.request)
    )
      return refuse("state_changed", { current: row ?? null });
    const label = `#${number(row.version)} r${row.version.split(":")[1]} [${row.version}, epoch ${registration.epoch}]`;
    const complete = (expects: string) => ({ module: "hub", version: row.version, expects });
    if (call.action === "show.instruction")
      return compose(
        registration.threadId,
        `Kerrigan — Show ${label} in full for my review. This is not an answer.`,
        complete("item_shown"),
      );
    if (call.action === "continue.instruction" && followUp) {
      const p = call.params;
      const choice =
        followUp.continuation === "choose" && p.choose && p.choose <= followUp.offers.length
          ? `For my request I choose offer ${p.choose}.`
          : p.branch &&
              followUp.outcome !== "ambiguous" &&
              ["choose", "branch"].includes(followUp.continuation ?? "")
            ? `For my request use branch ${p.branch}${p.stream ? `, line of work ${p.stream}` : ""}.`
            : followUp.continuation === "resume" && Object.keys(p).length === 0
              ? "Continue my request."
              : null;
      return choice
        ? compose(
            registration.threadId,
            `Kerrigan ${label} — ${choice}`,
            complete("request_progress"),
          )
        : refuse("state_changed");
    }
    if (!item) return refuse("unknown_target");
    if (item.interaction.mode === "chat") return refuse("chat_only");
    const { option, text } = call.params;
    const answer =
      option && item.options[option - 1]
        ? item.strict
          ? `I explicitly confirm option ${option}.`
          : `I choose option ${option}.`
        : text
          ? `${item.strict ? "I explicitly confirm this answer" : "My answer"}: ${text}`
          : null;
    if (!answer) return refuse("invalid_request");
    const message = `Kerrigan ${label} — ${answer}`;
    const key = binding(request, call, "reply.instruction", row.version, [item, registration]);
    if (call.action === "reply.prepare")
      return item.strict
        ? prepare(key, row.version, { item, text: message })
        : refuse("invalid_request");
    if (call.action !== "reply.instruction") return refuse("invalid_request");
    if (item.strict && !consume(call, key))
      return refuse(call.confirmation ? "confirmation_invalid" : "confirmation_required");
    if (!item.strict && call.confirmation) return refuse("confirmation_invalid");
    return compose(registration.threadId, message, complete("reply_accepted"));
  };

  const groupAction = (request: Request, call: Action) => {
    const group = [...state.groups.groups, ...(state.groupsNext?.groups ?? [])].find(
      (candidate) =>
        candidate.groupId === call.target.groupId &&
        candidate.repositoryId === call.target.repositoryId,
    );
    const task = group?.tasks.find(({ taskId }) => taskId === call.target.taskId);
    if (!group || !task) return refuse("unknown_target");
    if (call.params !== undefined) return refuse("invalid_request");
    const refusal = cleanupRefusals.get(task.taskId);
    if (refusal || !task.settle.available)
      return refuse("owner_refused", { reason: refusal ?? task.settle.reason, link: group.link });
    const preview = previews.get(task.taskId);
    if (!preview?.integration.proof) return refuse("integration_unproven");
    const key = binding(request, call, "settle.instruction", preview.digest, [
      preview,
      group.leadThreadId,
    ]);
    if (call.action === "settle.prepare") return prepare(key, preview.digest, preview);
    if (call.action !== "settle.instruction") return refuse("invalid_request");
    if (call.expected !== preview.digest) return refuse("state_changed");
    if (!consume(call, key)) return refuse("confirmation_invalid");
    const text = `I confirm post-merge task.settle for group ${group.groupId}, task ${task.taskId}, worker ${preview.workerThreadId}, at head ${preview.headSha}, preview ${preview.digest}. Recheck the same ownership and merge evidence. Stop if anything changed.`;
    return compose(group.leadThreadId, text, {
      module: "groups",
      groupId: group.groupId,
      taskId: task.taskId,
      expects: "settled",
    });
  };

  const respond = (request: Request) => {
    const moduleResponse = journal.respond(request);
    if (moduleResponse !== undefined) return moduleResponse;
    const { path, method, url, init } = request;
    if (method === "GET" && path === "/v1/contexts" && state.checkouts !== null) {
      const all = state.checkouts.map((checkout) => ({
        repositoryId: "sample-repository",
        ...checkout,
      }));
      return ok({
        repositories: [...new Set(all.map(({ repositoryId }) => repositoryId))].map((id) => ({
          repositoryId: id,
          name: all.find(({ repositoryId }) => repositoryId === id)?.repository ?? "Sample",
          status: "ok",
          checkouts: listed(all.filter(({ repositoryId }) => repositoryId === id)),
        })),
      });
    }
    if (method === "GET" && (path === "/v1/hub" || path === "/v1/groups")) {
      const hub = path === "/v1/hub";
      const cursor = new URL(url).searchParams.get("cursor");
      const later = hub ? state.hubNext : state.groupsNext;
      if (cursor && state.failNextPage) return refuse("busy");
      return envelope(state.instanceId, cursor ? later : hub ? state.hub : state.groups, {
        revision: "sample-revision",
        nextCursor: !cursor && later ? "next page/2" : null,
      });
    }
    if (method !== "POST" || (path !== "/v1/hub/action" && path !== "/v1/groups/action"))
      return undefined;
    const call: Action = JSON.parse(String(init.body));
    actions.push(call);
    if (call.version !== 1 || call.instanceId !== state.instanceId)
      return refuse("instance_changed");
    const response =
      path === "/v1/hub/action" ? hubAction(request, call) : groupAction(request, call);
    return hooks.afterAction(call, response);
  };
  return {
    state,
    register,
    placeOf,
    journal,
    previews,
    cleanupRefusals,
    actions,
    instructions,
    hooks,
    expire,
    respond,
  };
};
