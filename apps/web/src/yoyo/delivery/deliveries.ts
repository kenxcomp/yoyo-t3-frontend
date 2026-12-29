import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as SubscriptionRef from "effect/SubscriptionRef";

import type { AttemptStore } from "./attempts";
import type { Delivery, PrepareResult, Submission, SubmitResult } from "./delivery";
import { makeFollower } from "./follower";
import { CurrentModules } from "./moduleAccess";
import { makeSubmission } from "./submission";
import type { YoyoThreads } from "./threads";
import { makeTracks } from "./tracks";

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

export const makeDeliveries: Effect.Effect<
  Deliveries,
  never,
  YoyoThreads | AttemptStore | Scope.Scope
> = Effect.gen(function* () {
  const modules = yield* CurrentModules;
  const tracks = yield* makeTracks;
  const follower = yield* makeFollower(tracks, modules);
  const submission = yield* makeSubmission(tracks, follower, modules);
  modules.listen(follower.observe);
  return {
    state: tracks.state,
    prepareAnswer: submission.prepareAnswer,
    submit: submission.submit,
    checkAgain: submission.checkAgain,
    lookAgain: follower.lookAgain,
  };
});
