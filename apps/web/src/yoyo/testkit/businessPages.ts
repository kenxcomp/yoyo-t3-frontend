import { BridgeAudit, type AuditSession } from "@t3tools/yoyo-link/audit";
import { BridgeModels, type ModelChoice, type ModelRoute } from "@t3tools/yoyo-link/models";
import { BridgeRetry, type RetryRun, type RetrySnapshot } from "@t3tools/yoyo-link/retry";
import * as Schema from "effect/Schema";

import replies from "../../../../../packages/yoyo-link/src/modules.replies.json";
import {
  NO_TARGET_READS,
  type ReviewSummary,
  type RetrySummary,
  type TargetReads,
} from "../connection/model";
import { bridgeContexts, capability } from "../connection/testkit/fixtures";
import { MODULE_START } from "../modulePlace";
import type { LocalThread, ShownPlace } from "../target/target";
import type { TargetModuleProps } from "../target/targetContext";
import { moduleContext } from "./moduleContext";
import { targetContext } from "./targetContext";

export const instanceId = "sample-instance";
export const threadId = "sample-thread";
const checkoutId = "sample-checkout";
export const reviewTarget = { module: "review", checkoutId, threadId, sessionId: null } as const;
export const retryTarget = { module: "retry", checkoutId, threadId } as const;
export const modelsTarget = { module: "models", checkoutId, threadId: null, taskId: null } as const;

const conversation: LocalThread = {
  threadId,
  title: "Export conversation",
  folder: "/sample/export",
  usedAt: 1,
  isArchived: false,
  isWorking: false,
};
const shown: ShownPlace = {
  project: {
    repositoryId: "repository",
    checkoutId,
    name: "Export project",
    folder: null,
    conversations: [conversation],
  },
  conversation,
  group: null,
  taskId: null,
  isGone: false,
};

export function pageContext() {
  const target = targetContext({ shown, projects: [shown.project] });
  const modules = moduleContext();
  return {
    ...target,
    ...modules,
    props(
      targets: Partial<TargetReads>,
      part: string | null = null,
      overrides: Partial<TargetModuleProps> = {},
    ): TargetModuleProps {
      return {
        ...target,
        ...modules,
        place: { ...MODULE_START, thread: threadId, part },
        view: {
          instanceId,
          capability,
          contexts: bridgeContexts(instanceId),
          checkoutKeys: new Map(),
          hub: { status: "missing", registration: "never", data: null, complete: true },
          groups: null,
          targets: { ...NO_TARGET_READS, ...targets },
          facts: target.facts,
        },
        ...overrides,
      };
    },
  };
}

export const audit = Schema.decodeSync(BridgeAudit)(replies["audit-session"].data);
export const auditSession = audit.sessions[0]!;
export const detail = audit.selected!;
export const category = detail.categories[0]!;
export const decision = category.decisions[0]!;

export function reviewRead(
  data: BridgeAudit = audit,
  session: AuditSession = auditSession,
): ReviewSummary {
  return {
    target: { ...reviewTarget, sessionId: session.scoped ? session.sessionId : null },
    status: "ok",
    revision: "audit-revision",
    complete: true,
    data: {
      audit: data,
      scoped: session.scoped ? [session] : [],
      shown: data.selected ? { session, detail: data.selected, patrols: data.patrols } : null,
    },
  };
}

export const recordedRetry = Schema.decodeSync(BridgeRetry)(replies["retry-blind-results"].data);
export const retrySession = recordedRetry.sessions[0]!;
export const candidate = retrySession.candidates[0]!;
export const emptyRetry: BridgeRetry = {
  facts: { catalog: "ok", runs: "ok" },
  runs: [],
  snapshots: [],
  combos: [],
  sessions: [],
  problems: [],
};

export function retryRead(data: BridgeRetry = emptyRetry): RetrySummary {
  return { target: retryTarget, status: "ok", revision: "retry-revision", complete: true, data };
}

export function run(ordinal: number): RetryRun {
  return {
    runId: `run-${ordinal}`,
    ordinal,
    status: "completed",
    provider: "test-provider",
    model: "round-model",
  };
}

export function snapshot(runId: string): RetrySnapshot {
  return {
    snapshotId: `snapshot-${runId}`,
    sourcePoint: { type: "run", runId },
    label: "Before export",
    inUse: false,
    createdAt: 1,
    dirtyCount: 2,
  };
}

export function route(model: string, effort = "low"): ModelRoute {
  return { provider: "test-provider", model, effort };
}

export function choice(model: string, label = model): ModelChoice {
  return {
    provider: "test-provider",
    model,
    label,
    efforts: ["low", "high"],
    defaultEffort: "low",
    access: "subscribed",
  };
}

export const recordedModels = Schema.decodeSync(BridgeModels)(replies.models.data);

export function modelsRead(data: BridgeModels, revision = "models-revision") {
  return { target: modelsTarget, status: "ok", revision, complete: true, data } as const;
}
