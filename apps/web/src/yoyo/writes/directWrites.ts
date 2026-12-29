import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type {
  AdoptionLook,
  AdoptionRequest,
  OpenWrite,
  WriteModule,
  WriteOutcome,
  WriteRequest,
} from "./write";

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

export const makeDirectWrites: Effect.Effect<DirectWrites> = Effect.gen(function* () {
  const state = yield* SubscriptionRef.make<ReadonlyMap<WriteModule, OpenWrite>>(new Map());
  const notNow = Effect.succeed({ status: "not_now" } as const);
  return {
    state,
    write: () => notNow,
    lookAgain: () => notNow,
    prepareAdoption: () => notNow,
  };
});
