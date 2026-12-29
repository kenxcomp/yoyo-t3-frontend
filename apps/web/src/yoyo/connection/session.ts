import type { BridgeAudit } from "@t3tools/yoyo-link/audit";
import type { YoyoContexts } from "@t3tools/yoyo-link/companion";
import type { BridgeOperation } from "@t3tools/yoyo-link/operations";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as SubscriptionRef from "effect/SubscriptionRef";

import type { AttemptStore } from "../delivery/attempts";
import { type Deliveries, makeDeliveries } from "../delivery/deliveries";
import { YoyoThreads } from "../delivery/threads";
import { CurrentModules, type ModuleAccess } from "../delivery/moduleAccess";
import type { WrapUp } from "../groups/wrapUp";
import { makeWrapUp } from "../groups/wrapUpService";
import type { ConversationTarget } from "../modulePlace";
import { makeRetryPlans, type RetryPlans } from "../retry/planRetry";
import type { PlanRows } from "../retry/planRows";
import type { ModuleTarget, ReviewTarget } from "../target/target";
import type { CandidateFiles, FilesRequest } from "../target/targetContext";
import { type DirectWrites, makeDirectWrites } from "../writes/directWrites";
import { makeOperations } from "../writes/operations";
import { makeWriteChecks, type WritePorts } from "../writes/writeChecks";
import { makeWriteLocks } from "../writes/writeLocks";
import { bridgeBody } from "./bridgeConnection";
import { postFacts, readEnableInstruction, readOperation } from "./bridgeRoutes";
import { encodeYoyoFacts } from "./facts";
import type { PublishedFacts, YoyoConnectionView, YoyoSessionState } from "./model";
import { makeModuleReader } from "./moduleReader";
import { readConversation } from "./moduleRoutes";
import { YoyoRequestError } from "./requestError";
import { makeSessionConnection, type ReadyConnection } from "./sessionConnection";
import { readFiles, readUses } from "./targetRoutes";
import { makeThreadPlaces } from "./threadPlaces";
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
  readonly refreshGroups: Effect.Effect<void>;
  /**
   * The module that the user sees. It is read at once and then every 15 seconds. Null while the
   * page is closed or hidden. Only a waiting delivery then still reads.
   */
  readonly watchModule: (module: "hub" | "groups" | null) => Effect.Effect<void>;
  /** The T3 link or thread ID behind a target, from the bridge for an item, a request or the hub. */
  readonly conversationOf: (target: ConversationTarget) => Effect.Effect<string, YoyoRequestError>;
  readonly deliveries: Deliveries;
  readonly wrapUp: WrapUp;
  /** The text that turns the hub on. The bridge changes nothing. */
  readonly enableInstruction: Effect.Effect<string, YoyoRequestError>;
  readonly publishFacts: (target: {
    readonly checkoutId: string;
    readonly threadId: string;
  }) => Effect.Effect<PublishedFacts>;
  /**
   * What review, retry or models show now. Every one is read at once and then every 15 seconds.
   * An empty list stops it.
   */
  readonly watchTargets: (targets: ReadonlyArray<ModuleTarget>) => Effect.Effect<void>;
  /** Reads these targets once more, for the page, and beside them the list of the conversations. */
  readonly refreshTargets: (targets: ReadonlyArray<ModuleTarget>) => Effect.Effect<void>;
  /** Null without a readable answer. */
  readonly readUses: (
    target: ReviewTarget,
    offset: number,
  ) => Effect.Effect<BridgeAudit["usage"] | null>;
  readonly readFiles: (request: FilesRequest) => Effect.Effect<CandidateFiles | null>;
  readonly writes: DirectWrites;
  readonly retryPlans: RetryPlans;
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
  YoyoTransport | YoyoLocalState | YoyoThreads | AttemptStore | PlanRows | Scope.Scope
> = Effect.gen(function* () {
  const local = yield* YoyoLocalState;
  const scope = yield* Effect.scope;

  const publish = Effect.fnUntraced(function* (
    { bridge, view }: ReadyConnection,
    { checkoutId, threadId }: Parameters<YoyoSession["publishFacts"]>[0],
  ) {
    const checkout = checkoutsOf(view).find((item) => item.checkoutId === checkoutId);
    if (checkout === undefined) return "unavailable";
    const facts = yield* local.facts({ checkout, threadId });
    const { instanceId } = bridge;
    const body = encodeYoyoFacts({ instanceId, checkoutId, threadId, ...facts });
    if (body === null) return facts.runs?.length === 0 ? "nothing" : "unavailable";
    return yield* postFacts(bridge, body).pipe(
      Effect.as(
        facts.catalog === null
          ? ("runs_only" as const)
          : facts.runs === null
            ? ("catalog_only" as const)
            : ("published" as const),
      ),
      Effect.orElseSucceed(() => "unavailable" as const),
    );
  });

  const connection = yield* makeSessionConnection({
    publishFirstFacts: (ready, sent) => {
      const target = lastKnownThread(ready.view, sent);
      return target === null ? Effect.succeed("unavailable") : publish(ready, target);
    },
    onReady: (hubStartedAt) => reader.connected(hubStartedAt),
  });
  const reader = yield* makeModuleReader(connection);
  const threads = yield* YoyoThreads;
  const places = makeThreadPlaces(connection, local);

  const whileReady = <A>(run: (ready: ReadyConnection) => Effect.Effect<A, YoyoRequestError>) =>
    Effect.suspend(() => {
      const ready = connection.ready();
      return ready === null
        ? Effect.fail(new YoyoRequestError({ reason: "not_connected" }))
        : run(ready);
    });

  const publishFacts: YoyoSession["publishFacts"] = (target) =>
    whileReady((ready) => publish(ready, target)).pipe(
      Effect.orElseSucceed(() => "unavailable" as const),
    );

  /** The bridge knows the rounds and the models only from here on, so what shows them is read again. */
  const publishForPage: YoyoSession["publishFacts"] = Effect.fnUntraced(function* (target) {
    const published = yield* publishFacts(target);
    if (published === "unavailable" || published === "nothing") return published;
    const shown = (["retry", "models"] as const).flatMap((module) => {
      const watched = reader.watchedTarget(module);
      return watched?.checkoutId === target.checkoutId ? [watched] : [];
    });
    // The page posts again after this, and the bridge forgets the rounds after a minute.
    yield* reader.refreshTargets(shown).pipe(Effect.timeoutOption("5 seconds"));
    return published;
  });

  yield* local.contextChanges.pipe(
    // A burst of changes needs only one more look at the current contexts.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() => connection.shareContexts),
    Effect.forkScoped,
  );

  const modules: ModuleAccess = {
    hub: () => connection.ready()?.view.hub ?? null,
    read: (module) => reader.read({ module }),
    readRetry: (threadId) =>
      Effect.suspend(() => {
        const view = connection.ready()?.view;
        const checkout = view && checkoutsOf(view).find((item) => item.threads.includes(threadId));
        if (checkout === undefined) return Effect.succeed(null);
        const { checkoutId } = checkout;
        return reader
          .read({ module: "retry", checkoutId, threadId })
          .pipe(Effect.map((read) => (read?.module === "retry" ? read : null)));
      }),
    placeOf: places.placeOf,
    listen: reader.listen,
    ask: (module, fields) =>
      whileReady(({ bridge }) =>
        bridge.request({
          method: "POST",
          path: `/v1/${module}/action`,
          body: bridgeBody(bridge.instanceId, fields),
        }),
      ).pipe(Effect.orElseSucceed(() => null)),
  };
  const deliveries = yield* makeDeliveries.pipe(Effect.provideService(CurrentModules, modules));
  const wrapUp = yield* makeWrapUp(deliveries, modules);
  const ports: WritePorts = { connection, reader, places, threads, publishFacts };
  const checks = makeWriteChecks(ports);
  const locks = yield* makeWriteLocks;
  const operations = makeOperations(connection);
  const writes = makeDirectWrites(ports, checks, locks, operations);
  const retryPlans = yield* makeRetryPlans(ports, checks, locks, operations, deliveries);
  // The hub is read whenever a connection becomes ready, and the retry data while it is shown.
  reader.listen(() => retryPlans.sync);

  return {
    refreshHub: Effect.asVoid(reader.read({ module: "hub" })),
    refreshGroups: Effect.asVoid(reader.read({ module: "groups" })),
    watchModule: reader.watch,
    conversationOf: (target) =>
      "thread" in target
        ? Effect.succeed(target.thread)
        : whileReady(({ bridge }) => readConversation(bridge, target)),
    deliveries,
    wrapUp,
    watchTargets: reader.watchTargets,
    // All reads of the contexts after a registration can have failed. The targets don't wait for it.
    refreshTargets: (targets) =>
      connection.contexts.pipe(
        Effect.forkIn(scope),
        Effect.andThen(reader.refreshTargets(targets)),
      ),
    readUses: (target, offset) =>
      whileReady(({ bridge }) => readUses(bridge, target, offset)).pipe(
        Effect.orElseSucceed(() => null),
      ),
    readFiles: (request) =>
      whileReady(({ bridge }) => readFiles(bridge, request)).pipe(Effect.orElseSucceed(() => null)),
    writes,
    retryPlans: retryPlans.service,
    state: connection.state,
    setPageOpen: connection.setPageOpen,
    askAgain: connection.askAgain,
    reconnect: connection.reconnect,
    release: connection.release,
    enableInstruction: whileReady(({ bridge }) => readEnableInstruction(bridge)),
    publishFacts: publishForPage,
    operation: (operationId) => whileReady(({ bridge }) => readOperation(bridge, operationId)),
  };
});
