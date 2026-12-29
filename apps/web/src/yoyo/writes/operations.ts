import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { BridgeRequest } from "../connection/bridgeConnection";
import type { ReadyConnection, SessionConnection } from "../connection/sessionConnection";
import type { OpenWrite, WriteOutcome } from "./write";
import { type Answer, answerOfLookup, answerOfWrite, isAboutRepeatOnly } from "./writeAnswer";

/** The bridge can still work on it after this time, so its end only loses the answer. */
export const WRITE_LIMIT = "120 seconds";
/** No request of this window can still arrive so long after it was sent. */
export const ARRIVES_WITHIN_MS = 120_000;
const CONNECTION_LIMIT = "2 minutes";
const REPEATS = 3;
const PENDING_DELAYS_MS = [1_000, 2_000, 4_000] as const;
const PENDING_DELAY_MS = 5_000;
export const PENDING_LIMIT_MS = 5 * 60_000;

export const pendingDelay = (look: number): number => PENDING_DELAYS_MS[look] ?? PENDING_DELAY_MS;

const UNKNOWN: WriteOutcome = { status: "unknown" };
const NO_RECORD: WriteOutcome = { status: "no_record" };
const NOT_NOW: WriteOutcome = { status: "not_now" };
const RELOAD: WriteOutcome = { status: "reload" };

/** One effect. Its ID and its body stay the same however often it is sent. */
export interface Operation {
  readonly operationId: string;
  readonly instanceId: string;
  readonly path: BridgeRequest["path"];
  readonly body: string;
  /** Milliseconds since the epoch, before the last `POST`. Null before the first one. */
  postedAt: number | null;
}

export const newOperationId = Effect.sync(() => SecureRandom.uuidV4Unsafe());

/** Another window has this operation now, so this one must not send it again. */
export const TAKEN = "taken";

/** What may follow a lost answer. `look` only asks for the record, because a repeat is not safe. */
export type NextStep = "repeat" | "look" | typeof TAKEN;

type Lookup = Answer | { readonly is: "lost" };

/** Sends an operation and finds out what became of it, also after a lost answer. */
export const makeOperations = (connection: Pick<SessionConnection, "ready" | "state">) => {
  /** Null if there is none within two minutes. */
  const awaitReady = SubscriptionRef.changes(connection.state).pipe(
    Stream.map(connection.ready),
    Stream.filter((ready): ready is ReadyConnection => ready !== null),
    Stream.runHead,
    Effect.timeoutOption(CONNECTION_LIMIT),
    Effect.map((ready) => Option.getOrNull(Option.flatten(ready))),
  );

  /** Reads the record. It changes nothing. */
  const lookUp = Effect.fnUntraced(function* (operationId: string) {
    const ready = connection.ready();
    if (ready === null) return { answer: { is: "lost" } as Lookup, instanceId: null };
    const { bridge } = ready;
    const path = `/v1/operations/${encodeURIComponent(operationId)}` as const;
    const answer: Lookup = yield* bridge.request({ method: "GET", path }).pipe(
      Effect.map(answerOfLookup),
      Effect.orElseSucceed((): Lookup => ({ is: "lost" })),
    );
    return { answer, instanceId: bridge.instanceId };
  });

  /** Whether an ID without a record can still get one: only from a request that is on its way. */
  const isWithoutRecord = Effect.fnUntraced(function* (
    operation: Pick<Operation, "instanceId" | "postedAt">,
    instanceId: string | null,
  ) {
    if (instanceId === null) return false;
    if (instanceId !== operation.instanceId) return true;
    const now = yield* Clock.currentTimeMillis;
    return now - (operation.postedAt ?? 0) >= ARRIVES_WITHIN_MS;
  });

  const post = Effect.fnUntraced(function* (
    operation: Operation,
    isRepeat: boolean,
  ): Effect.fn.Return<Lookup> {
    const bridge = connection.ready()?.bridge;
    if (bridge?.instanceId !== operation.instanceId) {
      return isRepeat ? { is: "lost" } : { is: "outcome", outcome: RELOAD };
    }
    operation.postedAt = yield* Clock.currentTimeMillis;
    const { path, body } = operation;
    const envelope = yield* bridge
      .request({ method: "POST", path, body, limit: WRITE_LIMIT })
      .pipe(Effect.catch(({ reason }) => Effect.succeed(reason)));
    if (typeof envelope === "string") {
      // The bridge says both before it takes the ID, but only about this one request.
      const isRefused = envelope === "draining" || envelope === "lease_revoked";
      return isRefused && !isRepeat ? { is: "outcome", outcome: NOT_NOW } : { is: "lost" };
    }
    return isRepeat && isAboutRepeatOnly(envelope)
      ? (yield* lookUp(operation.operationId)).answer
      : answerOfWrite(envelope);
  });

  /** The bridge still works on it, so its record is read again and again for five minutes. */
  const follow = Effect.fnUntraced(function* (
    operation: Operation,
    onPhase: (phase: OpenWrite["phase"]) => Effect.Effect<void>,
  ): Effect.fn.Return<WriteOutcome> {
    yield* onPhase("pending");
    const startedAt = yield* Clock.currentTimeMillis;
    for (let look = 0; ; look += 1) {
      const delay = pendingDelay(look);
      const now = yield* Clock.currentTimeMillis;
      if (now + delay - startedAt > PENDING_LIMIT_MS) return UNKNOWN;
      yield* Effect.sleep(delay);
      const { answer, instanceId } = yield* lookUp(operation.operationId);
      if (answer.is === "outcome") return answer.outcome;
      if (answer.is === "unknown_operation" && (yield* isWithoutRecord(operation, instanceId))) {
        return NO_RECORD;
      }
    }
  });

  /** One look at the record. It never sends the operation. */
  const look = Effect.fnUntraced(function* (
    operation: Operation,
    onPhase: (phase: OpenWrite["phase"]) => Effect.Effect<void>,
  ): Effect.fn.Return<WriteOutcome> {
    const { answer, instanceId } = yield* lookUp(operation.operationId);
    if (answer.is === "outcome") return answer.outcome;
    if (answer.is === "pending") return yield* follow(operation, onPhase);
    const isGone =
      answer.is === "unknown_operation" && (yield* isWithoutRecord(operation, instanceId));
    return isGone ? NO_RECORD : UNKNOWN;
  });

  const run = Effect.fnUntraced(function* (
    operation: Operation,
    hooks: {
      readonly onPhase: (phase: OpenWrite["phase"]) => Effect.Effect<void>;
      /** Asked before every repeat. */
      readonly beforeRepeat: Effect.Effect<NextStep>;
    },
  ): Effect.fn.Return<WriteOutcome | typeof TAKEN> {
    let answer = yield* post(operation, false);
    for (let repeats = 0; ; repeats += 1) {
      if (answer.is === "outcome") return answer.outcome;
      if (answer.is === "pending") return yield* follow(operation, hooks.onPhase);
      yield* hooks.onPhase("checking");
      const ready = yield* awaitReady;
      if (ready === null) return UNKNOWN;
      // An ID of another instance is never sent again, because its record decides.
      if (ready.bridge.instanceId !== operation.instanceId) {
        return yield* look(operation, hooks.onPhase);
      }
      if (repeats === REPEATS) return UNKNOWN;
      const next = yield* hooks.beforeRepeat;
      if (next === TAKEN) return TAKEN;
      if (next === "look") return yield* look(operation, hooks.onPhase);
      answer = yield* post(operation, true);
    }
  });

  return { run, look, lookUp };
};
export type Operations = ReturnType<typeof makeOperations>;
