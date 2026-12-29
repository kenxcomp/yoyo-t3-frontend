import type { BridgeHub } from "@t3tools/yoyo-link/hub";
import * as Effect from "effect/Effect";

import type { YoyoHubSummary } from "../connection/model";
import type { AttemptRow } from "./attempts";
import type { CleanupTask, Refused, Submission, SubmitResult } from "./delivery";
import { refused } from "./instructions";
import { isReadable, type ModuleAccess } from "./moduleAccess";
import { isCleanupFree } from "./rules";
import { findTask, openItems, type Subject } from "./subject";
import type { YoyoThreads } from "./threads";

/** The conversation that takes a message, and the epoch that its text was made for. */
export type Target = Pick<AttemptRow, "threadId" | "epoch">;

type Blocked = Extract<SubmitResult, { readonly status: "blocked" }>;

const targetOfHub = (
  summary: YoyoHubSummary | null,
): { readonly hub: BridgeHub; readonly target: Target | null } | null => {
  if (summary === null || summary.data === null || !isReadable(summary.status)) return null;
  const { status, threadId, epoch } = summary.data.registration;
  const target = status === "active" && threadId !== null ? { threadId, epoch } : null;
  return { hub: summary.data, target };
};

/** The hub of the last read, before anything is asked. */
export const knownHubTarget = (modules: ModuleAccess): Effect.Effect<Target, Refused> => {
  const known = targetOfHub(modules.hub());
  if (known === null) return Effect.fail(refused("no_answer"));
  return known.target === null
    ? Effect.fail(refused("state_changed"))
    : Effect.succeed(known.target);
};

/** Whether the subject is listed as it was at the click. */
const isOpenIn = (
  hub: BridgeHub,
  { about, kind }: Subject,
  requestState: string | null,
): boolean => {
  if ("item" in about) return openItems(hub).some(({ version }) => version === about.item);
  if ("request" in about) {
    const request = hub.requests.find(({ version }) => version === about.request);
    return request !== undefined && (kind !== "continue" || request.state === requestState);
  }
  return true;
};

/**
 * A new read must still show the same hub and the same open version. The epoch is that of the
 * time before the instruction, because the instruction names none.
 */
export const requireHub = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  target: Target,
  subject: Subject,
  requestState: string | null,
): Effect.fn.Return<void, Refused> {
  const read = yield* modules.read("hub");
  const now = read?.module === "hub" ? targetOfHub(read.summary) : null;
  if (read === null || now === null) return yield* Effect.fail(refused("no_answer"));
  if (now.target?.threadId !== target.threadId || now.target.epoch !== target.epoch) {
    return yield* Effect.fail(refused("target_moved"));
  }
  if (isOpenIn(now.hub, subject, requestState)) return;
  return yield* Effect.fail(refused(read.summary.complete ? "state_changed" : "no_answer"));
});

/** A new read must still show the same lead, and after an earlier message that it had no effect. */
export const requireLead = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  task: CleanupTask,
  leadThreadId: string,
  hasEarlierAttempt: boolean,
): Effect.fn.Return<void, Refused> {
  const read = yield* modules.read("groups");
  if (read?.module !== "groups" || read.summary.data === null || !isReadable(read.summary.status)) {
    return yield* Effect.fail(refused("no_answer"));
  }
  const found = findTask(read.summary.data.groups, task);
  if (found === null) {
    return yield* Effect.fail(refused(read.summary.complete ? "state_changed" : "no_answer"));
  }
  if (found.group.leadThreadId !== leadThreadId) {
    return yield* Effect.fail(refused("target_moved"));
  }
  if (hasEarlierAttempt && !isCleanupFree(found.task)) {
    return yield* Effect.fail(refused("refused", { conversation: found.group.link }));
  }
});

/** The hub refuses a queued confirmation and a queued answer to a changed item. */
export const needsIdleHub = (submission: Submission): boolean =>
  submission.kind === "answer" && (submission.item.strict || submission.item.rev > 1);

export const requireOpenGate = Effect.fnUntraced(function* (
  threads: YoyoThreads["Service"],
  threadId: string,
  needsIdle: boolean,
): Effect.fn.Return<void, Blocked> {
  const gate = yield* threads.gate(threadId);
  if (!gate.open) return yield* Effect.fail({ status: "blocked", gate: gate.reason } as const);
  if (needsIdle && gate.working) {
    return yield* Effect.fail({ status: "blocked", gate: "hub_working" } as const);
  }
});
