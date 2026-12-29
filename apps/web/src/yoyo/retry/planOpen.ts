import { PlannedSession } from "@t3tools/yoyo-link/retry";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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
import { planKey, type PlanRow, type PlanRows, sessionKey } from "./planRows";

const decodePlanned = Schema.decodeUnknownOption(PlannedSession);
/** The session that a plan has made. Null for every end without one. */
export const plannedSession = (outcome: WriteOutcome): PlannedSession | null =>
  outcome.status === "done" ? Option.getOrNull(decodePlanned(outcome.result)) : null;

/** What the record of an operation says about the session of a plan. */
export type PlanEnd =
  | { readonly is: "session"; readonly sessionId: string }
  | { readonly is: "no_record" }
  /** The plan has ended, but its record names no session. */
  | { readonly is: "unnamed" }
  /** Nothing was planned. */
  | { readonly is: "ended"; readonly outcome: WriteOutcome };

const endOf = (outcome: WriteOutcome): PlanEnd => {
  switch (outcome.status) {
    case "done": {
      const sessionId = plannedSession(outcome)?.sessionId;
      return sessionId === undefined ? { is: "unnamed" } : { is: "session", sessionId };
    }
    case "unconfirmed":
    case "open":
      return { is: "unnamed" };
    case "no_record":
      return { is: "no_record" };
    default:
      return { is: "ended", outcome };
  }
};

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
  /** Runs once a look has found the end, while the plan still is in `open`. */
  beforeRelease: (threadId: string) => Effect.Effect<void>,
) {
  const runFork = yield* FiberSet.makeRuntime<never>();
  const open = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  const unanswered = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  const settled = yield* SubscriptionRef.make<ReadonlyMap<string, PlanEnd>>(new Map());
  /** The last plan that was clicked here, by conversation. Null until it has its operation. */
  const clicked = new Map<string, string | null>();
  /** The operations whose end the click itself was told. */
  const answered = new Set<string>();
  /** The connection that was asked last. One that has not said it in time is not asked again. */
  const asked = new Map<string, BridgeConnection>();
  /** The looks that go on, by operation. Another window can have removed the row by now. */
  const looking = new Map<string, PlanRow>();
  /** The operations whose last look has ended without an answer. */
  const ended = new Set<string>();

  /** Changes the row only while it is still this open plan. */
  const updateOpen = (key: string, operationId: string, change: (row: PlanRow) => PlanRow | null) =>
    rows.update(key, (row) =>
      row !== null && row.operationId === operationId ? change(row) : row,
    );

  /** Another window can plan for this conversation too. Its end is not that of the click here. */
  const note = ({ threadId, operationId }: PlanRow, end: PlanEnd) =>
    answered.has(operationId) || (clicked.has(threadId) && clicked.get(threadId) !== operationId)
      ? Effect.void
      : SubscriptionRef.update(settled, (ends) => new Map(ends).set(threadId, end));

  /** From this click on, `settled` is about its plan only. */
  const startClick = (threadId: string) => {
    clicked.set(threadId, null);
    return SubscriptionRef.update(
      settled,
      (ends) => new Map([...ends].filter(([noted]) => noted !== threadId)),
    );
  };
  const nameClick = (threadId: string, operationId: string) => {
    clicked.set(threadId, operationId);
  };
  /** The click itself has got its answer, so `settled` is about every later plan again. */
  const endClick = (threadId: string) => {
    const operationId = clicked.get(threadId);
    if (operationId != null) answered.add(operationId);
    clicked.delete(threadId);
  };

  /**
   * The session gets its own row before the open one goes, so one of them always knows the folder.
   * False if that failed. Then the open row is still there, and a later look settles it again.
   */
  const settle = Effect.fnUntraced(
    function* (environmentId: string, row: PlanRow, outcome: WriteOutcome) {
      const { threadId, operationId } = row;
      const sessionId = plannedSession(outcome)?.sessionId ?? null;
      if (sessionId !== null) {
        const own = sessionKey(environmentId, threadId, sessionId);
        yield* rows.update(own, () => ({ ...row, sessionId }));
      }
      yield* updateOpen(planKey(environmentId, threadId), operationId, () => null);
      return true;
    },
    Effect.orElseSucceed(() => false),
  );
  /** For an outcome that no click has got, so that the page can say it. */
  const settleLater = Effect.fnUntraced(function* (
    environmentId: string,
    row: PlanRow,
    outcome: WriteOutcome,
  ) {
    const isSettled = yield* settle(environmentId, row, outcome);
    if (isSettled) yield* note(row, endOf(outcome));
    return isSettled;
  });

  /** Whether nothing is left to find out about this row. */
  const askOnce = Effect.fnUntraced(function* (environmentId: string, row: PlanRow) {
    const { operationId, instanceId, threadId } = row;
    const look = yield* operations.lookUp(operationId);
    if (look.answer.is === "outcome") {
      return yield* settleLater(environmentId, row, look.answer.outcome);
    }
    if (look.answer.is !== "unknown_operation" || look.instanceId === null) return false;
    const now = yield* Clock.currentTimeMillis;
    // The other window writes `at` before each of its requests, so the row is read again here.
    let isDropped = false;
    const left = yield* updateOpen(planKey(environmentId, threadId), operationId, (current) => {
      isDropped = look.instanceId !== instanceId || now - current.at >= ARRIVES_WITHIN_MS;
      return isDropped ? null : current;
    }).pipe(Effect.option);
    // Another window that has removed the row can have found the session.
    if (isDropped && Option.isSome(left)) yield* note(row, { is: "no_record" });
    return Option.isSome(left) && left.value?.operationId !== operationId;
  });

  /** False if the bridge has not said it in time. */
  const ask = Effect.fnUntraced(function* (environmentId: string, row: PlanRow) {
    const startedAt = yield* Clock.currentTimeMillis;
    for (let look = 0; ; look += 1) {
      if (yield* askOnce(environmentId, row)) return true;
      const delay = pendingDelay(look);
      const now = yield* Clock.currentTimeMillis;
      if (now + delay - startedAt > PENDING_LIMIT_MS) return false;
      yield* Effect.sleep(delay);
    }
  });

  const startLook = (environmentId: string, row: PlanRow) => {
    const { operationId, threadId } = row;
    const bridge = connection.ready()?.bridge;
    if (bridge !== undefined) asked.set(operationId, bridge);
    looking.set(operationId, row);
    ended.delete(operationId);
    return runFork(
      ask(environmentId, row).pipe(
        Effect.tap((isSettled) => (isSettled ? beforeRelease(threadId) : Effect.void)),
        Effect.catchDefect(() =>
          Effect.logError("A look at a Yoyo retry plan failed unexpectedly.").pipe(
            Effect.as(false),
          ),
        ),
        Effect.map((isSettled) => {
          looking.delete(operationId);
          if (!isSettled) ended.add(operationId);
        }),
        Effect.andThen(sync),
      ),
    );
  };

  const show = (
    ref: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>,
    plans: ReadonlyArray<PlanRow>,
  ) => {
    const next = new Set(plans.map(({ threadId }) => threadId));
    return isSameSet(next, SubscriptionRef.getUnsafe(ref))
      ? Effect.void
      : SubscriptionRef.set(ref, next);
  };

  const sync: Effect.Effect<void> = Effect.gen(function* () {
    const environmentId = yield* threads.environmentId;
    const all = yield* rows.all.pipe(Effect.option);
    if (environmentId === null || Option.isNone(all)) return;
    const stored = [...all.value].flatMap(([key, row]) =>
      key === planKey(environmentId, row.threadId) ? [row] : [],
    );
    const bridge = connection.ready()?.bridge;
    for (const row of bridge === undefined ? [] : stored) {
      const { operationId } = row;
      const isAsked = looking.has(operationId) || asked.get(operationId) === bridge;
      if (!isAsked && !isOwn(operationId)) startLook(environmentId, row);
    }
    yield* show(open, [...stored, ...looking.values()]);
    yield* show(
      unanswered,
      stored.filter(({ operationId }) => ended.has(operationId)),
    );
  });

  /** The session that this open plan has made, or null. Undefined while the bridge can't say it. */
  const sessionOf = ({ operationId }: PlanRow) =>
    operations
      .lookUp(operationId)
      .pipe(
        Effect.map(({ answer }) =>
          answer.is === "outcome" ? (plannedSession(answer.outcome)?.sessionId ?? null) : undefined,
        ),
      );

  /** Asks for the stored operation of this conversation once more. It only reads. */
  const lookAgain = Effect.fnUntraced(function* (threadId: string) {
    const environmentId = yield* threads.environmentId;
    const all = yield* rows.all.pipe(Effect.option);
    if (environmentId === null || Option.isNone(all)) return;
    const row = all.value.get(planKey(environmentId, threadId));
    const isLooking = row !== undefined && (looking.has(row.operationId) || isOwn(row.operationId));
    const look = row === undefined || isLooking ? null : startLook(environmentId, row);
    yield* sync;
    if (look !== null) yield* Fiber.await(look);
  });

  return {
    open,
    unanswered,
    settled,
    startClick,
    nameClick,
    endClick,
    sync,
    lookAgain,
    sessionOf,
    settle,
    settleLater,
    updateOpen,
  };
});
export type OpenPlans = Effect.Success<ReturnType<typeof makeOpenPlans>>;
