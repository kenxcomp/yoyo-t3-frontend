import { PlannedSession } from "@t3tools/yoyo-link/retry";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { BridgeConnection } from "../connection/bridgeConnection";
import type { SessionConnection } from "../connection/sessionConnection";
import type { YoyoThreads } from "../delivery/threads";
import {
  ARRIVES_WITHIN_MS,
  type Operations,
  PENDING_LIMIT_MS,
  pendingDelay,
} from "../writes/operations";
import type { WriteOutcome } from "../writes/write";
import { planKey, type PlanRow, type PlanRows } from "./planRows";

const decodePlanned = Schema.decodeUnknownOption(PlannedSession);
/** The session that a plan has made. Null for every end without one. */
export const plannedSession = (outcome: WriteOutcome): PlannedSession | null =>
  outcome.status === "done" ? Option.getOrNull(decodePlanned(outcome.result)) : null;

const isSameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === right.size && [...left].every((value) => right.has(value));

/** The plans whose outcome no window knows yet. It asks for those that this window has not sent. */
export const makeOpenPlans = Effect.fnUntraced(function* (
  rows: PlanRows["Service"],
  threads: YoyoThreads["Service"],
  connection: Pick<SessionConnection, "ready">,
  operations: Operations,
  /** The operation that the open write of this window is about. */
  isOwn: (operationId: string) => boolean,
) {
  const runFork = yield* FiberSet.makeRuntime<never>();
  const open = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  /** The connection that was asked last. One that has not said it in time is not asked again. */
  const asked = new Map<string, BridgeConnection>();
  const running = new Set<string>();

  /** Changes the row only while it is still this open plan. */
  const updateOpen = (key: string, operationId: string, change: (row: PlanRow) => PlanRow | null) =>
    rows.update(key, (row) =>
      row !== null && row.operationId === operationId && row.sessionId === null ? change(row) : row,
    );

  const settle = (key: string, operationId: string, outcome: WriteOutcome) => {
    const sessionId = plannedSession(outcome)?.sessionId ?? null;
    return updateOpen(key, operationId, (row) =>
      sessionId === null ? null : { ...row, sessionId },
    ).pipe(Effect.ignore);
  };

  /** Whether nothing is left to find out about this row. */
  const askOnce = Effect.fnUntraced(function* (key: string, { operationId, instanceId }: PlanRow) {
    const look = yield* operations.lookUp(operationId);
    if (look.answer.is === "outcome") {
      yield* settle(key, operationId, look.answer.outcome);
      return true;
    }
    if (look.answer.is !== "unknown_operation" || look.instanceId === null) return false;
    const now = yield* Clock.currentTimeMillis;
    // The other window writes `at` before each of its requests, so the row is read again here.
    const row = yield* updateOpen(key, operationId, (current) =>
      look.instanceId !== instanceId || now - current.at >= ARRIVES_WITHIN_MS ? null : current,
    ).pipe(Effect.option);
    if (Option.isNone(row)) return false;
    return row.value?.operationId !== operationId || row.value.sessionId !== null;
  });

  const ask = Effect.fnUntraced(function* (key: string, row: PlanRow) {
    const startedAt = yield* Clock.currentTimeMillis;
    for (let look = 0; ; look += 1) {
      if (yield* askOnce(key, row)) return;
      const delay = pendingDelay(look);
      const now = yield* Clock.currentTimeMillis;
      if (now + delay - startedAt > PENDING_LIMIT_MS) return;
      yield* Effect.sleep(delay);
    }
  });

  const sync: Effect.Effect<void> = Effect.gen(function* () {
    const environmentId = yield* threads.environmentId;
    const all = yield* rows.all.pipe(Effect.option);
    if (environmentId === null || Option.isNone(all)) return;
    const unsettled = [...all.value].filter(
      ([key, row]) => row.sessionId === null && key === planKey(environmentId, row.threadId),
    );
    const next = new Set(unsettled.map(([, { threadId }]) => threadId));
    if (!isSameSet(next, SubscriptionRef.getUnsafe(open))) yield* SubscriptionRef.set(open, next);
    const bridge = connection.ready()?.bridge;
    if (bridge === undefined) return;
    for (const [key, row] of unsettled) {
      const { operationId } = row;
      const isAsked = running.has(operationId) || asked.get(operationId) === bridge;
      if (isAsked || isOwn(operationId)) continue;
      running.add(operationId);
      asked.set(operationId, bridge);
      runFork(
        ask(key, row).pipe(
          Effect.catchDefect(() =>
            Effect.logError("A look at a Yoyo retry plan failed unexpectedly."),
          ),
          Effect.andThen(Effect.sync(() => running.delete(operationId))),
          Effect.andThen(sync),
        ),
      );
    }
  });

  return {
    open,
    sync,
    settle,
    updateOpen,
  };
});
export type OpenPlans = Effect.Success<ReturnType<typeof makeOpenPlans>>;
