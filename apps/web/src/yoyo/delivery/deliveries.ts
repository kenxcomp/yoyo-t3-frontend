import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { AttemptStore } from "./attempts";
import type { Delivery, PrepareResult, Refused, Submission, SubmitResult } from "./delivery";
import type { YoyoThreads } from "./threads";

/** The messages of this window, each sent at most once for a click. They outlive the page. */
export interface Deliveries {
  /** By `Delivery.key`. */
  readonly state: SubscriptionRef.SubscriptionRef<ReadonlyMap<string, Delivery>>;
  /** Asks for the preview of a strict answer. It sends nothing. */
  readonly prepareAnswer: (item: HubItem, answer: HubAnswer) => Effect.Effect<PrepareResult>;
  /** The full order of plan section 2.2. Interrupting the caller does not stop it. */
  readonly submit: (submission: Submission) => Effect.Effect<SubmitResult>;
  /** Sends the same identity and text once more, after all checks. */
  readonly checkAgain: (key: string) => Effect.Effect<SubmitResult>;
  /** Only reads, and starts the 30 minutes again. */
  readonly lookAgain: (key: string) => Effect.Effect<void>;
}

const NOT_BUILT: Refused = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
};

export const makeDeliveries: Effect.Effect<
  Deliveries,
  never,
  YoyoThreads | AttemptStore | Scope.Scope
> = Effect.gen(function* () {
  const state = yield* SubscriptionRef.make<ReadonlyMap<string, Delivery>>(new Map());
  return {
    state,
    prepareAnswer: () => Effect.succeed(NOT_BUILT),
    submit: () => Effect.succeed(NOT_BUILT),
    checkAgain: () => Effect.succeed(NOT_BUILT),
    lookAgain: () => Effect.void,
  };
});
