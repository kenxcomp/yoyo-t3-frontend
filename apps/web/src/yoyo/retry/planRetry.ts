import type { ModelRoute } from "@t3tools/yoyo-link/models";
import { type BridgeRetry, retryInstruction } from "@t3tools/yoyo-link/retry";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type * as SubscriptionRef from "effect/SubscriptionRef";

import { bridgeBody } from "../connection/bridgeConnection";
import { attemptKey, AttemptStore } from "../delivery/attempts";
import type { Deliveries } from "../delivery/deliveries";
import { deliveryKey, type Submission, type SubmitResult } from "../delivery/delivery";
import { refused } from "../delivery/instructions";
import type { ClosedGate, ThreadGate } from "../delivery/threads";
import type { RetryTarget } from "../target/target";
import { newOperationId, type Operation, type Operations } from "../writes/operations";
import { isSeenStartUnchanged } from "../writes/seenRetry";
import type { WriteOutcome } from "../writes/write";
import { actionPath } from "../writes/writeBody";
import type { WriteChecks, WritePorts } from "../writes/writeChecks";
import type { HeldWrite, WriteLocks } from "../writes/writeLocks";
import { makeOpenPlans, type PlanEnd, plannedSession } from "./planOpen";
import { planKey, type PlanRow, PlanRows, sessionKey } from "./planRows";

/** Where a retry starts from. */
export type RetryStart = { readonly runId: string } | { readonly snapshotId: string };

export interface RetryPlan {
  readonly instanceId: string;
  readonly target: RetryTarget;
  /** The folder of the conversation on the screen at the click. Only its digest is ever stored. */
  readonly folder: string | null;
  readonly seen: BridgeRetry;
  readonly start: RetryStart;
  /** 1 to 12 different models. */
  readonly candidates: ReadonlyArray<ModelRoute>;
  readonly blind: boolean;
  /** The whole request, as the page shows it with the extra instruction. */
  readonly prompt: string;
}

/** Why the message to the conversation was not sent, although the session exists. */
export type StartResult =
  | SubmitResult
  /** The conversation works in another folder now, or it is not in this project any more. */
  | { readonly status: "moved" }
  /** Nothing is left to start. */
  | { readonly status: "changed" };

export type PlanOutcome =
  /** The session exists. `started` says whether its message was sent. */
  | {
      readonly status: "planned";
      readonly sessionId: string;
      readonly started: StartResult;
    }
  /** The conversation can't take a message now. Nothing was written. */
  | { readonly status: "blocked"; readonly gate: ClosedGate }
  /** The conversation has an active or queued run. Nothing was written. */
  | { readonly status: "working" }
  /** This Mac could not note the plan, so nothing was sent. */
  | { readonly status: "not_recordable" }
  | Exclude<WriteOutcome, { readonly status: "done" | "unconfirmed" | "open" }>;

export interface StartRequest {
  readonly instanceId: string;
  readonly target: RetryTarget;
  /** As for a plan. A session that has a stored folder keeps that one. */
  readonly folder: string | null;
  readonly sessionId: string;
  /** The attempt of the delivery that the page shows, 0 for none. */
  readonly shownAttempt: number;
}

export interface RetryPlans {
  /** The conversations with a plan whose outcome is not known, in any window. */
  readonly open: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>;
  /** Those of `open` whose look has ended without an answer. Nothing asks for them by itself. */
  readonly unanswered: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>;
  /**
   * How the last plan has ended whose outcome only a look has found, by conversation. After a click
   * without an answer it is about the plan of that click.
   */
  readonly settled: SubscriptionRef.SubscriptionRef<ReadonlyMap<string, PlanEnd>>;
  /** Looks for the outcome of the open plan of a conversation again. It never sends the plan. */
  readonly lookAgain: (threadId: string) => Effect.Effect<void>;
  /** One session and one message. Interrupting the caller does not stop it. */
  readonly plan: (plan: RetryPlan) => Effect.Effect<PlanOutcome>;
  /** Sends the message of a session that exists. It never makes another session. */
  readonly start: (request: StartRequest) => Effect.Effect<StartResult>;
}

const planBody = (plan: RetryPlan, operationId: string, expected: string) =>
  bridgeBody(plan.instanceId, {
    operationId,
    action: "session.plan",
    target: { checkoutId: plan.target.checkoutId, threadId: plan.target.threadId },
    expected,
    params: {
      ...("runId" in plan.start
        ? { anchor: { type: "run", runId: plan.start.runId } }
        : { snapshotId: plan.start.snapshotId }),
      candidates: plan.candidates.map(({ provider, model, effort }) => ({
        provider,
        model,
        effort,
      })),
      mode: "worktree",
      blind: plan.blind,
      prompt: plan.prompt,
      originPrompt: "",
      replacePrompt: true,
    },
  });

/** The words of a delivery for the two results that only a retry has. */
const startResultOf = (result: SubmitResult): StartResult => {
  if (result.status !== "refused") return result;
  if (result.reason === "target_moved") return { status: "moved" };
  return result.reason === "state_changed" ? { status: "changed" } : result;
};

const UNKNOWN = { status: "unknown" } as const;

const notedAt = (step: ReturnType<PlanRows["Service"]["update"]>) =>
  step.pipe(Effect.mapError((): PlanOutcome => ({ status: "not_recordable" })));

const refusalOf = (gate: ThreadGate): PlanOutcome =>
  gate.open ? { status: "working" } : { status: "blocked", gate: gate.reason };

/** A plan with a row, so no other one of this conversation can be sent. */
interface ReservedPlan {
  readonly row: PlanRow;
  readonly operation: Operation;
}

/** One plan makes one session, and its message goes through the deliveries like every other one. */
export const makeRetryPlans = Effect.fnUntraced(function* (
  { connection, reader, places, threads }: WritePorts,
  checks: WriteChecks,
  locks: WriteLocks,
  operations: Operations,
  deliveries: Deliveries,
) {
  const rows = yield* PlanRows;
  const attempts = yield* AttemptStore;
  const plans = yield* makeOpenPlans(
    rows,
    threads,
    connection,
    operations,
    (operationId) => locks.get("retry")?.operation?.operationId === operationId,
    // The new session is on the page before its controls unlock.
    (threadId) => {
      const shown = reader.watchedTarget("retry");
      return shown?.threadId === threadId ? reader.refreshTargets([shown]) : Effect.void;
    },
  );
  const runFork = yield* FiberSet.makeRuntime<never>();

  /** The digest of the folder in the delivery row of a session. */
  const sentFolder = Effect.fnUntraced(function* (
    environmentId: string,
    session: { readonly threadId: string; readonly sessionId: string },
  ) {
    const sent = yield* attempts.all;
    return sent.get(attemptKey(environmentId, deliveryKey.retry(session)))?.folder;
  });

  /** The session's row keeps the folder until the delivery row has it. No result proves that. */
  const send = Effect.fnUntraced(function* (
    environmentId: string,
    submission: Extract<Submission, { readonly kind: "retry" }>,
  ) {
    const result = startResultOf(yield* deliveries.submit(submission));
    const kept = yield* sentFolder(environmentId, submission).pipe(Effect.option);
    if (Option.getOrUndefined(kept) !== undefined) {
      const { threadId, sessionId } = submission;
      yield* rows
        .update(sessionKey(environmentId, threadId, sessionId), () => null)
        .pipe(Effect.ignore);
    }
    return result;
  });

  /**
   * The digest of the folder that a session was planned in. Null if this page has not made it, and
   * undefined if it can't be known yet.
   */
  const plannedFolder = Effect.fnUntraced(function* (
    environmentId: string,
    { target: { threadId }, sessionId }: StartRequest,
  ) {
    const folder = yield* sentFolder(environmentId, { threadId, sessionId });
    if (folder !== undefined) return folder;
    // An unreadable row must stop the start here, so they are not read with `all`.
    const read = (rowKey: string) => rows.update(rowKey, (row) => row);
    // The open plan can have made this session. It is read first, because it goes last.
    const open = yield* read(planKey(environmentId, threadId));
    const own = yield* read(sessionKey(environmentId, threadId, sessionId));
    if (own !== null) return own.folder;
    if (open === null) return null;
    const made = yield* plans.sessionOf(open);
    return made === undefined ? undefined : made === sessionId ? open.folder : null;
  });

  const planNow = Effect.fnUntraced(function* (
    plan: RetryPlan,
    write: HeldWrite,
  ): Effect.fn.Return<PlanOutcome, PlanOutcome> {
    const { instanceId, target, start } = plan;
    const { checkoutId, threadId } = target;
    yield* checks.requireShown(plan);
    yield* locks.show(write, "sending");
    const environmentId = yield* threads.environmentId;
    if (environmentId === null) return { status: "blocked", gate: "offline" };
    const key = planKey(environmentId, threadId);
    let reserved = null as ReservedPlan | null;

    const reserve = Effect.fnUntraced(function* (request: {
      readonly folder: string;
      readonly expected: string;
    }): Effect.fn.Return<ReservedPlan, PlanOutcome> {
      const { folder, expected } = request;
      const operationId = yield* newOperationId;
      const at = yield* Clock.currentTimeMillis;
      const row = { operationId, instanceId, checkoutId, threadId, folder, sessionId: null, at };
      const body = planBody(plan, operationId, expected);
      const operation = {
        operationId,
        instanceId,
        path: actionPath("retry"),
        body,
        postedAt: null,
      };
      // No look of this window may ask for the row, so the write has it first.
      write.operation = operation;
      const written = yield* notedAt(rows.update(key, (current) => current ?? row));
      if (written?.operationId === operationId) {
        reserved = { row, operation };
        yield* plans.takeOver(threadId, operationId);
      }
      yield* plans.sync;
      return reserved ?? (yield* Effect.fail<PlanOutcome>({ status: "busy" }));
    });
    /** With the time of the repeat that follows. Without the row it must not be sent. */
    const renew = Effect.fnUntraced(function* (
      own: ReservedPlan,
    ): Effect.fn.Return<ReservedPlan, PlanOutcome> {
      const { operationId } = own.row;
      const at = yield* Clock.currentTimeMillis;
      const left = yield* notedAt(plans.updateOpen(key, operationId, (row) => ({ ...row, at })));
      return left?.operationId === operationId
        ? own
        : yield* Effect.fail<PlanOutcome>({ status: "busy" });
    });
    const check = checks.checkOfCode({
      target,
      shownFolder: plan.folder,
      refuse: refusalOf,
      facts: "runId" in start ? "both" : "catalog",
      expected: (now) => isSeenStartUnchanged(start, plan.seen, now),
      note: (request) => (reserved === null ? reserve(request) : renew(reserved)),
    });

    const { row, operation } = yield* check.pipe(
      Effect.tapError(() =>
        reserved === null
          ? Effect.void
          : plans
              .updateOpen(key, reserved.row.operationId, () => null)
              .pipe(Effect.ignore, Effect.andThen(plans.sync)),
      ),
    );
    const readAfter = reader.refreshTargets([reader.watchedTarget("retry") ?? target]);
    // A later look only finds the session. Its message then waits for a click on "Start".
    write.onKnown = (outcome) =>
      plans
        .settleLater(environmentId, row, outcome)
        .pipe(Effect.andThen(readAfter), Effect.andThen(plans.sync));
    const outcome = yield* operations.run(operation, {
      onPhase: (phase) => locks.show(write, phase),
      mayRepeat: Effect.isSuccess(check),
    });
    if (outcome.status === "unknown") return outcome;
    const settled = yield* plans.settle(environmentId, row, outcome);
    yield* plans.sync;
    if (
      outcome.status !== "done" &&
      outcome.status !== "unconfirmed" &&
      outcome.status !== "open"
    ) {
      if (outcome.status !== "reload") yield* readAfter;
      return outcome;
    }
    const planned = plannedSession(outcome);
    // Without a name, or if another window has settled it too and can have started it.
    if (planned === null || settled === "gone") {
      yield* plans.note(row, outcome);
      yield* readAfter;
      write.operation = null;
      return UNKNOWN;
    }
    const { sessionId, instruction } = planned;
    const { kind, text } = instruction;
    const isForThis = kind === "compose" && instruction.threadId === threadId && text !== null;
    const started: StartResult =
      isForThis && text !== ""
        ? yield* send(environmentId, {
            kind: "retry",
            threadId,
            sessionId,
            text,
            folder: row.folder,
            shownAttempt: 0,
          })
        : { status: "moved" };
    yield* readAfter;
    return { status: "planned", sessionId, started };
  });

  const planOf = Effect.fnUntraced(function* (plan: RetryPlan, write: HeldWrite) {
    const outcome = yield* planNow(plan, write).pipe(
      Effect.catch((ended) => Effect.succeed(ended)),
    );
    // The answer to an unknown one can only come later.
    if (outcome.status !== "unknown" && write.operation !== null) {
      plans.answer(plan.target.threadId, write.operation.operationId);
    }
    return outcome;
  });

  const startNow = Effect.fnUntraced(function* (
    request: StartRequest,
  ): Effect.fn.Return<StartResult> {
    const { instanceId, target, sessionId, shownAttempt } = request;
    const { checkoutId, threadId } = target;
    if (connection.ready()?.bridge.instanceId !== instanceId) return { status: "changed" };
    const environmentId = yield* threads.environmentId;
    if (environmentId === null) return { status: "blocked", gate: "offline" };
    const planned = yield* plannedFolder(environmentId, request).pipe(Effect.option);
    if (Option.isNone(planned)) return refused("not_recordable");
    if (planned.value === undefined) return refused("no_answer");
    let folder = planned.value;
    if (folder === null) {
      const place = yield* places.placeAt(target, request.folder);
      if (place === null) return refused("no_answer");
      if (place.proof === "unknown") return refused("unplaced");
      if (place.proof === "elsewhere") return { status: "moved" };
      folder = place.folder;
    } else {
      // The delivery compares a stored folder with the one of T3, so it needs no other proof.
      const place = yield* places.placeOf(threadId);
      if (place === null) return refused("no_answer");
      if (place.checkoutId !== checkoutId) return { status: "moved" };
    }
    const text = retryInstruction(sessionId);
    return yield* send(environmentId, {
      kind: "retry",
      threadId,
      sessionId,
      text,
      folder,
      shownAttempt,
    });
  });

  const service: RetryPlans = {
    open: plans.open,
    unanswered: plans.unanswered,
    settled: plans.settled,
    lookAgain: plans.lookAgain,
    plan: (plan) =>
      Effect.suspend(() => {
        const write = locks.take("retry", "session.plan");
        if (write === null) return Effect.succeed({ status: "busy" } as const);
        return locks.run(write, planOf(plan, write));
      }),
    start: (request) =>
      Effect.suspend(() => {
        const done = Deferred.makeUnsafe<StartResult>();
        runFork(
          startNow(request).pipe(
            Effect.catchDefect(() =>
              Effect.logError("A Yoyo retry could not be started.").pipe(
                Effect.as<StartResult>(refused("refused")),
              ),
            ),
            Effect.flatMap((result) => Deferred.succeed(done, result)),
          ),
        );
        return Deferred.await(done);
      }),
  };
  return { service, sync: plans.sync };
});
