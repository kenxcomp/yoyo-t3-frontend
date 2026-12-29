import type { ModelRoute } from "@t3tools/yoyo-link/models";
import type { BridgeRetry } from "@t3tools/yoyo-link/retry";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { SubmitResult } from "../delivery/delivery";
import type { ClosedGate } from "../delivery/threads";
import type { RetryTarget } from "../target/target";
import type { WriteOutcome } from "../writes/write";

/** Where a retry starts from. */
export type RetryStart = { readonly runId: string } | { readonly snapshotId: string };

export interface RetryPlan {
  readonly instanceId: string;
  readonly target: RetryTarget;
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
  readonly sessionId: string;
  /** The attempt of the delivery that the page shows, 0 for none. */
  readonly shownAttempt: number;
}

export interface RetryPlans {
  /** The conversations with a plan whose outcome is not known, in any window. */
  readonly open: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>;
  /** One session and one message. Interrupting the caller does not stop it. */
  readonly plan: (plan: RetryPlan) => Effect.Effect<PlanOutcome>;
  /** Sends the message of a session that exists. It never makes another session. */
  readonly start: (request: StartRequest) => Effect.Effect<StartResult>;
}

export const makeRetryPlans: Effect.Effect<RetryPlans> = Effect.gen(function* () {
  return {
    open: yield* SubscriptionRef.make<ReadonlySet<string>>(new Set()),
    plan: () => Effect.succeed({ status: "not_now" } as const),
    start: () => Effect.succeed({ status: "changed" } as const),
  };
});
