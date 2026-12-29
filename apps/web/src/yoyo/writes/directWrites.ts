import { BridgeAdoptionPreparation } from "@t3tools/yoyo-link/retry";
import { decodeBridgeData } from "@t3tools/yoyo-link/bridge";
import * as Effect from "effect/Effect";
import type * as SubscriptionRef from "effect/SubscriptionRef";

import { bridgeBody } from "../connection/bridgeConnection";
import type { ModuleTarget } from "../target/target";
import { newOperationId, type Operation, type Operations, WRITE_LIMIT } from "./operations";
import type {
  AdoptionLook,
  AdoptionRequest,
  OpenWrite,
  WriteModule,
  WriteOutcome,
  WriteRequest,
} from "./write";
import { answerOfWrite } from "./writeAnswer";
import { actionPath, writeBody } from "./writeBody";
import type { WriteChecks, WritePorts } from "./writeChecks";
import type { HeldWrite, WriteLocks } from "./writeLocks";

/** The writes that the user makes with one click. Only this service has an `operationId`. */
export interface DirectWrites {
  /** At most one for each module. */
  readonly state: SubscriptionRef.SubscriptionRef<ReadonlyMap<WriteModule, OpenWrite>>;
  /** Interrupting the caller does not stop it. */
  readonly write: (request: WriteRequest) => Effect.Effect<WriteOutcome>;
  /** Asks for the operation of an `unknown` write once more. It only reads. */
  readonly lookAgain: (module: WriteModule) => Effect.Effect<WriteOutcome>;
  /** What an adoption would do. It changes nothing. */
  readonly prepareAdoption: (request: AdoptionRequest) => Effect.Effect<AdoptionLook>;
}

const NOTHING_IS_READ_AFTER: ReadonlySet<WriteOutcome["status"]> = new Set([
  "busy",
  "reload",
  "facts",
  "unplaced",
  "unknown",
]);
const UNKNOWN: WriteOutcome = { status: "unknown" };

const lookOf = (outcome: WriteOutcome): AdoptionLook => {
  switch (outcome.status) {
    case "changed":
    case "refused":
    case "reload":
    case "unplaced":
      return outcome;
    case "dispatcher":
      return { status: "refused", reason: null };
    default:
      return { status: "not_now" };
  }
};

export const makeDirectWrites = (
  { connection, reader }: WritePorts,
  checks: WriteChecks,
  locks: WriteLocks,
  operations: Operations,
): DirectWrites => {
  /** The page may show another target by now. Then that one must not be replaced. */
  const readAfter = (target: ModuleTarget, outcome: WriteOutcome) =>
    NOTHING_IS_READ_AFTER.has(outcome.status)
      ? Effect.void
      : reader.refreshTargets([reader.watchedTarget(target.module) ?? target]);

  const writeNow = Effect.fnUntraced(function* (request: WriteRequest, write: HeldWrite) {
    const { instanceId, module, target } = request;
    const { expected, mayRepeat } = yield* checks.prepare(request).pipe(
      // The retry data was read for this check, and nothing was written since then.
      Effect.tapError((outcome) => (module === "retry" ? Effect.void : readAfter(target, outcome))),
    );
    const operationId = yield* newOperationId;
    const operation: Operation = {
      operationId,
      instanceId,
      path: actionPath(module),
      body: writeBody(request, operationId, expected),
      postedAt: null,
    };
    write.operation = operation;
    write.onKnown = (outcome) => readAfter(target, outcome);
    const outcome = yield* operations.run(operation, {
      onPhase: (phase) => locks.show(write, phase),
      mayRepeat,
    });
    yield* readAfter(target, outcome);
    return outcome;
  });

  return {
    state: locks.state,
    write: (request) =>
      Effect.suspend(() => {
        const write = locks.take(request.module, request.change.action);
        if (write === null) return Effect.succeed({ status: "busy" } as const);
        return locks.run(
          write,
          checks.requireShown(request).pipe(
            Effect.andThen(locks.show(write, "sending")),
            Effect.andThen(writeNow(request, write)),
            Effect.catch((outcome) => Effect.succeed(outcome)),
          ),
        );
      }),
    lookAgain: (module) =>
      Effect.suspend(() => {
        const write = locks.get(module);
        const operation = write?.operation ?? null;
        if (write === null) return Effect.succeed({ status: "no_record" } as const);
        if (operation === null || locks.phaseOf(module) !== "unknown") {
          return Effect.succeed(UNKNOWN);
        }
        return locks.run<WriteOutcome>(
          write,
          locks.show(write, "checking").pipe(
            Effect.andThen(operations.look(operation, (phase) => locks.show(write, phase))),
            Effect.tap((outcome) =>
              outcome.status === "unknown" ? Effect.void : write.onKnown(outcome),
            ),
          ),
        );
      }),
    prepareAdoption: Effect.fn("DirectWrites.prepareAdoption")(
      function* (request): Effect.fn.Return<AdoptionLook, WriteOutcome> {
        if (locks.get("retry") !== null) return { status: "not_now" };
        yield* checks.requireShown(request);
        const bridge = connection.ready()?.bridge;
        if (bridge === undefined) return { status: "reload" };
        const { isStillHere } = yield* checks.requirePlace(request.target);
        if (!(yield* isStillHere)) return { status: "changed" };
        const { checkoutId, threadId } = request.target;
        const envelope = yield* bridge
          .request({
            method: "POST",
            path: actionPath("retry"),
            body: bridgeBody(bridge.instanceId, {
              action: "adopt.prepare",
              target: { checkoutId, threadId },
              params: request.params,
            }),
            limit: WRITE_LIMIT,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (envelope === null) return { status: "not_now" };
        if (envelope.error !== undefined) {
          const answer = answerOfWrite(envelope);
          return answer.is === "outcome" ? lookOf(answer.outcome) : { status: "not_now" };
        }
        return yield* decodeBridgeData(BridgeAdoptionPreparation, envelope).pipe(
          Effect.map((prepared) => ({ status: "prepared", prepared }) as const),
          Effect.orElseSucceed(() => ({ status: "not_now" }) as const),
        );
      },
      Effect.catch((outcome) => Effect.succeed(lookOf(outcome))),
    ),
  };
};
