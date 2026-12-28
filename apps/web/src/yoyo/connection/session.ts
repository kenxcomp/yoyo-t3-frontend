import type { BridgeOperation } from "@t3tools/yoyo-link/bridge";
import { BridgeErrorCode } from "@t3tools/yoyo-link/bridge";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { YoyoSessionState } from "./model";
import type { YoyoLocalState, YoyoTransport } from "./transport";

export class YoyoRequestError extends Schema.TaggedError<YoyoRequestError>()("YoyoRequestError", {
  reason: Schema.Union([
    BridgeErrorCode,
    Schema.Literals(["not_connected", "network", "timed_out", "invalid_response"]),
  ]),
}) {}

export interface YoyoSession {
  readonly state: SubscriptionRef.SubscriptionRef<YoyoSessionState>;
  /** The first `true` starts the session. `false` only stops the 30-second retries. */
  readonly setPageOpen: (open: boolean) => Effect.Effect<void>;
  /** Asks for a dialog after a refusal, a timeout or a restart of the companion. */
  readonly askAgain: Effect.Effect<void>;
  readonly reconnect: Effect.Effect<void>;
  /** Ends the pairing and all retries, because the window goes away. */
  readonly release: Effect.Effect<void>;
  readonly refreshHub: Effect.Effect<void>;
  /** The text that turns the hub on. The bridge changes nothing. */
  readonly enableInstruction: Effect.Effect<string, YoyoRequestError>;
  readonly publishFacts: (target: {
    readonly checkoutId: string;
    readonly threadId: string;
  }) => Effect.Effect<"published" | "unavailable">;
  readonly operation: (
    operationId: string,
  ) => Effect.Effect<BridgeOperation["operation"], YoyoRequestError>;
}

/** One session for each renderer. All fibers end with the scope. */
export const makeYoyoSession: Effect.Effect<
  YoyoSession,
  never,
  YoyoTransport | YoyoLocalState | Scope.Scope
> = Effect.gen(function* () {
  const state = yield* SubscriptionRef.make<YoyoSessionState>({ status: "starting" });
  const notConnected = Effect.fail(new YoyoRequestError({ reason: "not_connected" }));
  return {
    state,
    setPageOpen: () => Effect.void,
    askAgain: Effect.void,
    reconnect: Effect.void,
    release: Effect.void,
    refreshHub: Effect.void,
    enableInstruction: notConnected,
    publishFacts: () => Effect.succeed("unavailable"),
    operation: () => notConnected,
  };
});
