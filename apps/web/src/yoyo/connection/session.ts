import type { BridgeOperation } from "@t3tools/yoyo-link/bridge";
import type { YoyoContexts } from "@t3tools/yoyo-link/companion";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as SubscriptionRef from "effect/SubscriptionRef";

import { postFacts, readEnableInstruction, readHub, readOperation } from "./bridgeRoutes";
import { encodeYoyoFacts } from "./facts";
import type { YoyoConnectionView, YoyoSessionState } from "./model";
import { YoyoRequestError } from "./requestError";
import { makeSessionConnection, type ReadyConnection } from "./sessionConnection";
import { YoyoLocalState, type YoyoTransport } from "./transport";

export { YoyoRequestError } from "./requestError";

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

const checkoutsOf = (view: YoyoConnectionView) =>
  view.contexts.repositories.flatMap((repository) => repository.checkouts);

/** The most recently used one of the sent threads that the bridge knows. */
const lastKnownThread = (view: YoyoConnectionView, sent: YoyoContexts) => {
  const checkouts = checkoutsOf(view);
  for (const { threadId } of sent.threads.toReversed()) {
    const checkout = checkouts.find((item) => item.threads.includes(threadId));
    if (checkout !== undefined) return { checkoutId: checkout.checkoutId, threadId };
  }
  return null;
};

/** One session for each renderer. All fibers end with the scope. */
export const makeYoyoSession: Effect.Effect<
  YoyoSession,
  never,
  YoyoTransport | YoyoLocalState | Scope.Scope
> = Effect.gen(function* () {
  const local = yield* YoyoLocalState;

  const publish = Effect.fnUntraced(function* (
    { bridge, view }: ReadyConnection,
    { checkoutId, threadId }: Parameters<YoyoSession["publishFacts"]>[0],
  ) {
    const checkout = checkoutsOf(view).find((item) => item.checkoutId === checkoutId);
    if (checkout === undefined) return "unavailable";
    const facts = yield* local.facts({ checkout, threadId });
    const { instanceId } = bridge;
    const body = encodeYoyoFacts({ instanceId, checkoutId, threadId, ...facts });
    if (body === null) return "unavailable";
    return yield* postFacts(bridge, body).pipe(
      Effect.as("published" as const),
      Effect.orElseSucceed(() => "unavailable" as const),
    );
  });

  const connection = yield* makeSessionConnection({
    publishFirstFacts: (ready, sent) => {
      const target = lastKnownThread(ready.view, sent);
      return target === null ? Effect.succeed("unavailable") : publish(ready, target);
    },
  });

  const whileReady = <A>(run: (ready: ReadyConnection) => Effect.Effect<A, YoyoRequestError>) =>
    Effect.suspend(() => {
      const ready = connection.ready();
      return ready === null
        ? Effect.fail(new YoyoRequestError({ reason: "not_connected" }))
        : run(ready);
    });

  yield* local.contextChanges.pipe(
    // A burst of changes needs only one more look at the current contexts.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() => connection.shareContexts),
    Effect.forkScoped,
  );

  return {
    state: connection.state,
    setPageOpen: connection.setPageOpen,
    askAgain: connection.askAgain,
    reconnect: connection.reconnect,
    release: connection.release,
    refreshHub: whileReady(({ bridge }) =>
      readHub(bridge).pipe(Effect.flatMap((hub) => connection.updateView(bridge, { hub }))),
    ).pipe(Effect.ignore),
    enableInstruction: whileReady(({ bridge }) => readEnableInstruction(bridge)),
    publishFacts: (target) =>
      whileReady((ready) => publish(ready, target)).pipe(
        Effect.orElseSucceed(() => "unavailable" as const),
      ),
    operation: (operationId) => whileReady(({ bridge }) => readOperation(bridge, operationId)),
  };
});
