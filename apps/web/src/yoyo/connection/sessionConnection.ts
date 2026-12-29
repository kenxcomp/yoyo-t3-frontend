import { BRIDGE_CONTRACT_VERSION, type BridgeContexts } from "@t3tools/yoyo-link/bridge";
import {
  type CredentialsPayload,
  HELPER_REVISION,
  type YoyoContexts,
} from "@t3tools/yoyo-link/companion";
import {
  generateEncryptionKey,
  generateSigningKey,
  keyThumbprint,
} from "@t3tools/yoyo-link/pairing";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { type BridgeConnection, makeBridgeConnection } from "./bridgeConnection";
import { readContexts, sayHello } from "./bridgeRoutes";
import {
  type CompanionLink,
  type CompanionPin,
  openCompanionLink,
  type WindowKeys,
} from "./companionLink";
import {
  approval,
  AttemptEnded,
  type Ending,
  offline,
  offlineReason,
  waitsForHelper,
} from "./ending";
import {
  NO_TARGET_READS,
  type PublishedFacts,
  type YoyoConnectionView,
  type YoyoSessionState,
} from "./model";
import { type CheckoutKeys, nextCheckoutKeys, nextSharedNames } from "../target/target";
import { readHubModule } from "./moduleRoutes";
import type { RegisteredThreads } from "./registration";
import type { YoyoRequestError } from "./requestError";
import { YoyoLocalState, YoyoTransport } from "./transport";

const RETRY_AFTER = "30 seconds";
const LOOK_FOR_HELPER_AFTER = "5 seconds";
/** After an update of the frontend the helper needs a moment to write its file again. */
const MISSING_FILE_READS = { times: 2, schedule: Schedule.spaced("1 second") };
/** The pauses before a failed read of new contexts is repeated: about 2 and 10 seconds later. */
const READ_AGAIN_AFTER = ["2 seconds", "8 seconds"] as const;
/** So many losses without one hello in between are no restart. The next attempts then wait. */
const LOSSES_IN_A_ROW = 10;

export interface ReadyConnection {
  readonly bridge: BridgeConnection;
  readonly view: YoyoConnectionView;
}

const contextsKey = (contexts: YoyoContexts) => JSON.stringify(contexts);
const ended = (ending: Ending) => new AttemptEnded({ ending });
const requestEnded = (error: YoyoRequestError) => ended(offline(offlineReason(error.reason)));

/**
 * The connection of this window: one loop makes one attempt after another. Everything that ends
 * an attempt or a ready connection goes through `lose`, which first forgets the credentials.
 */
export const makeSessionConnection = Effect.fnUntraced(function* (input: {
  /** Runs once beside each ready connection. `sent` are the contexts of its attempt. */
  readonly publishFirstFacts: (
    ready: ReadyConnection,
    sent: YoyoContexts,
  ) => Effect.Effect<PublishedFacts>;
  /** Runs for each ready connection. Its hub was read from this time on. */
  readonly onReady: (hubStartedAt: number) => void;
}) {
  const transport = yield* YoyoTransport;
  const local = yield* YoyoLocalState;
  const sessionScope = yield* Effect.scope;
  const runFork = yield* FiberSet.makeRuntime<never>();
  const state = yield* SubscriptionRef.make<YoyoSessionState>({ status: "starting" });
  const show = (next: YoyoSessionState) => SubscriptionRef.set(state, next);

  let isStarted = false;
  let isPageOpen = false;
  /** One dialog may open without a click, because the first visit of the page is one. */
  let mayAsk = true;
  /** The page keeps its command while the session looks for the helper once more. */
  let isLookingAgain = false;
  let wasConnected = false;
  let keys: WindowKeys | null = null;
  let pin: CompanionPin | null = null;
  let link: { readonly to: CompanionLink; readonly scope: Scope.Closeable } | null = null;
  let sentContexts: YoyoContexts | null = null;
  /** What was sent proves no place, so equal contexts are sent once more. */
  let isShareDue = false;
  /** Reads of the contexts can overtake each other, and an older one must not replace a newer one. */
  let listings = 0;
  let shownListing = 0;
  /** The confirmed registrations, and how many of them were there before the last good read. */
  let confirmations = 0;
  let listedConfirmations = 0;
  /** They stay for as long as the bridge instance, also while nothing is shown. */
  let keyed: { readonly instanceId: string; readonly keys: CheckoutKeys } | null = null;
  /** The names of more than one checkout. They stay for as long as the window. */
  let sharedNames: ReadonlySet<string> = new Set();
  let attempts = 0;
  let lossesInARow = 0;
  let offlineSince: number | null = null;
  /** The last view, also while the connection is lost. */
  let view: YoyoConnectionView | null = null;
  let bridge: BridgeConnection | null = null;
  let isReady = false;
  let greeted: BridgeConnection | null = null;
  let onLoss: ((ending: Ending) => void) | null = null;
  let rest: {
    readonly ending: Ending;
    readonly wake: (by: "click" | "retry") => void;
    readonly stopTimer: () => void;
  } | null = null;

  const dropBridge = () => {
    const lost = bridge;
    bridge = null;
    isReady = false;
    lost?.drop();
  };
  const lose = (ending: Ending) => {
    // Waiting fibers can resume inside these calls, so everything is reset before them.
    const notify = onLoss;
    onLoss = null;
    dropBridge();
    notify?.(ending);
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => bridge?.drop()));

  const closeLink = Effect.suspend(() => {
    const closing = link;
    link = null;
    sentContexts = null;
    return closing === null ? Effect.void : Scope.close(closing.scope, Exit.void);
  });

  const updateView = Effect.fnUntraced(function* (
    of: BridgeConnection,
    change: Partial<YoyoConnectionView>,
  ) {
    if (!isReady || bridge !== of || view === null) return;
    view = { ...view, ...change };
    yield* show({ status: "ready", view });
  });

  const readListing = Effect.fnUntraced(function* (of: BridgeConnection) {
    const confirmed = confirmations;
    listings += 1;
    const order = listings;
    const contexts = yield* readContexts(of);
    listedConfirmations = Math.max(listedConfirmations, confirmed);
    return { contexts, order };
  });
  const toView = ({ instanceId }: BridgeConnection, now: BridgeContexts) => {
    const known = keyed?.instanceId === instanceId ? keyed.keys : new Map<string, string>();
    sharedNames = nextSharedNames(sharedNames, known, now);
    keyed = { instanceId, keys: nextCheckoutKeys(known, now, sharedNames) };
    return { contexts: now, checkoutKeys: keyed.keys };
  };
  /** What the bridge lists now, for the page too. Null without an answer. */
  const contexts: Effect.Effect<BridgeContexts | null> = Effect.suspend(() => {
    const of = isReady ? bridge : null;
    if (of === null) return Effect.succeed(null);
    return readListing(of).pipe(
      Effect.tap(({ contexts: now, order }) => {
        if (order < shownListing) return Effect.void;
        shownListing = order;
        return JSON.stringify(view?.contexts) === JSON.stringify(now)
          ? Effect.void
          : updateView(of, toView(of, now));
      }),
      Effect.map(({ contexts: now }) => now),
      Effect.orElseSucceed(() => null),
    );
  });

  /** A new conversation can be chosen once the bridge lists it, which is after its confirmation. */
  const readRegistered = Effect.gen(function* () {
    const of = bridge;
    const confirmed = confirmations;
    const isDue = () => isReady && bridge === of && listedConfirmations < confirmed;
    if (isDue()) yield* contexts;
    for (const pause of READ_AGAIN_AFTER) {
      if (!isDue()) return;
      yield* Effect.sleep(pause);
      if (isDue()) yield* contexts;
    }
  });

  const greet = Effect.fnUntraced(
    function* (of: BridgeConnection, consumerId: string) {
      greeted = of;
      return yield* sayHello(of, consumerId);
    },
    (effect, of) =>
      Effect.ensuring(
        effect,
        Effect.sync(() => {
          if (greeted === of) greeted = null;
        }),
      ),
  );
  const greetAgain = (of: BridgeConnection, consumerId: string) =>
    greet(of, consumerId).pipe(
      Effect.flatMap((capability) => {
        lossesInARow = 0;
        const isSame =
          capability.mode === view?.capability.mode && capability.reason === view.capability.reason;
        return isSame ? Effect.void : updateView(of, { capability });
      }),
      Effect.ignore,
    );

  const adopt = (credentials: CredentialsPayload) => {
    if (credentials.service.contractVersion !== BRIDGE_CONTRACT_VERSION) return null;
    bridge = makeBridgeConnection({ transport, credentials, onLost: lose });
    return bridge;
  };

  const showAttempt = Effect.suspend(() => {
    isLookingAgain = false;
    return show(view === null ? { status: "starting" } : { status: "reconnecting", view });
  });

  const openLink = Effect.gen(function* () {
    yield* closeLink;
    const endpoint = yield* transport.readEndpoint.pipe(
      Effect.retry({
        ...MISSING_FILE_READS,
        while: ({ reason }) => reason === "companion_missing",
      }),
      Effect.mapError((error) => ended(offline(error.reason))),
    );
    if ((endpoint.helper ?? 0) < HELPER_REVISION) return yield* ended(offline("helper_outdated"));
    if (isLookingAgain) yield* showAttempt;
    const thumbprint = yield* keyThumbprint(endpoint.publicKey).pipe(
      Effect.mapError(() => ended(offline("endpoint_invalid"))),
    );
    const isRestarted = pin !== null && pin.thumbprint !== thumbprint;
    pin = { publicKey: endpoint.publicKey, thumbprint };
    if (isRestarted && !mayAsk) return yield* ended(approval("companion_restarted"));
    keys ??= yield* Effect.all({
      sign: generateSigningKey(),
      encrypt: generateEncryptionKey(),
    }).pipe(Effect.orDie);
    const consumerId = keys.sign.thumbprint;
    const scope = yield* Scope.fork(sessionScope);
    const to = yield* openCompanionLink({
      transport,
      port: endpoint.port,
      pin,
      keys,
      locale: yield* local.locale,
      resumeOnly: !mayAsk,
      onProve: () => {
        mayAsk = false;
      },
      onApproval: (step, code) => show({ status: "approval", step, code }),
      onTick: () => {
        if (bridge === null) return false;
        if (greeted !== bridge) runFork(greetAgain(bridge, consumerId));
        return true;
      },
      onLeaseLost: () => {
        // An old lease can also end while the next one is on its way.
        if (bridge !== null) lose(offline("bridge_failed", "at_once"));
      },
      onRegistered: () => {
        confirmations += 1;
        // An attempt looks for this at its end.
        if (isReady) runFork(readRegistered);
      },
      onClose: dropBridge,
      onEnd: (ending) => {
        const isIdle = onLoss === null;
        lose(ending);
        if (isIdle) runFork(closeLink);
      },
    }).pipe(
      Scope.provide(scope),
      Effect.onError(() => Scope.close(scope, Exit.void)),
    );
    link = { to, scope };
    return to;
  });

  const attempt = Effect.gen(function* () {
    const to = link?.to.isOpen() === true ? link.to : yield* openLink;
    if (view === null) yield* show({ status: "connecting" });
    const sent = yield* local.contexts;
    sentContexts = sent;
    isShareDue = false;
    yield* to.sendContexts(sent);
    attempts += 1;
    const held = yield* to.connect(attempts, adopt);
    if (held === null) return yield* ended(offline("contract_unsupported", "manual"));
    const { instanceId } = held;
    if (view !== null && view.instanceId !== instanceId) {
      // Its handles belong to the instance that is gone.
      view = {
        ...view,
        instanceId,
        contexts: { repositories: [] },
        checkoutKeys: new Map(),
        hub: {
          status: "pending",
          registration: view.hub.registration,
          data: null,
          complete: false,
        },
        groups: null,
        targets: NO_TARGET_READS,
        facts: "pending",
      };
      yield* show({ status: "reconnecting", view });
    }
    const hubStartedAt = yield* Clock.currentTimeMillis;
    const { listing, ...next } = yield* Effect.all({
      capability: greet(held, to.consumerId),
      listing: readListing(held),
      hub: readHubModule(held),
    }).pipe(
      // What has ended the connection also ends this attempt, and knows the reason.
      Effect.catch((error) => (bridge === held ? requestEnded(error) : Effect.never)),
    );
    if (bridge !== held) return yield* Effect.never;
    view = {
      instanceId,
      ...next,
      ...toView(held, listing.contexts),
      groups: view?.groups ?? null,
      targets: view?.targets ?? NO_TARGET_READS,
      facts: "pending",
    };
    shownListing = listing.order;
    isReady = true;
    wasConnected = true;
    offlineSince = null;
    yield* show({ status: "ready", view });
    runFork(
      input
        .publishFirstFacts({ bridge: held, view }, sent)
        .pipe(Effect.flatMap((facts) => updateView(held, { facts }))),
    );
    input.onReady(hubStartedAt);
    // The confirmation can have come after that read had started.
    runFork(readRegistered);
  });

  /** Waits for the user, the page or the timer. */
  const waitForWake = Effect.fnUntraced(function* (ending: Ending) {
    const woken = yield* Deferred.make<"click" | "retry">();
    const wake = (by: "click" | "retry") => {
      Deferred.doneUnsafe(woken, Effect.succeed(by));
    };
    const retries = ending.status === "offline" && ending.next !== "manual" && isPageOpen;
    const timer = retries
      ? yield* Effect.sleep(waitsForHelper(ending) ? LOOK_FOR_HELPER_AFTER : RETRY_AFTER).pipe(
          Effect.andThen(Effect.sync(() => wake("retry"))),
          Effect.forkChild({ startImmediately: true }),
        )
      : null;
    rest = { ending, wake, stopTimer: () => timer?.interruptUnsafe() };
    if (ending.status === "approval") {
      yield* showApproval(ending);
    } else {
      offlineSince ??= yield* Clock.currentTimeMillis;
      const { reason } = ending;
      yield* show({ status: "offline", since: offlineSince, reason, wasConnected });
    }
    isLookingAgain = (yield* Deferred.await(woken)) === "retry" && waitsForHelper(ending);
    rest = null;
    if (timer !== null) yield* Fiber.interrupt(timer);
  });
  /** Nothing of the old pairing is shown again. */
  const showApproval = ({ step }: Ending & { readonly status: "approval" }) => {
    view = null;
    offlineSince = null;
    return show({ status: "approval", step, code: null });
  };

  const run = Effect.gen(function* () {
    while (true) {
      if (!isLookingAgain) yield* showAttempt;
      const lost = yield* Deferred.make<never, AttemptEnded>();
      onLoss = (ending) => Deferred.doneUnsafe(lost, Effect.fail(ended(ending)));
      let wasReady = false;
      const { ending }: AttemptEnded = yield* attempt.pipe(
        Effect.catchDefect(() =>
          Effect.logError("An attempt of the Yoyo session failed unexpectedly.").pipe(
            Effect.andThen(ended(offline("companion_unreachable"))),
          ),
        ),
        Effect.raceFirst(Deferred.await(lost)),
        Effect.tap(() =>
          Effect.sync(() => {
            wasReady = true;
          }),
        ),
        Effect.andThen(Deferred.await(lost)),
        Effect.flip,
      );
      lose(ending);
      if (link?.to.isOpen() === false) yield* closeLink;
      const isAtOnce = ending.status === "offline" && ending.next === "at_once";
      if (wasReady && isAtOnce && lossesInARow < LOSSES_IN_A_ROW) {
        lossesInARow += 1;
        continue;
      }
      yield* waitForWake(ending);
    }
  });

  /** Changed contexts of an open page. The companion passes them on at once. */
  const shareContexts = Effect.gen(function* () {
    if (!isPageOpen || sentContexts === null) return;
    const current = yield* local.contexts;
    if (link === null || sentContexts === null) return;
    if (!isShareDue && contextsKey(current) === contextsKey(sentContexts)) return;
    sentContexts = current;
    isShareDue = false;
    yield* link.to.sendContexts(current).pipe(Effect.ignore);
  });

  return {
    state,
    ready: (): ReadyConnection | null =>
      isReady && bridge !== null && view !== null ? { bridge, view } : null,
    updateView,
    contexts,
    shareContexts,
    /** The next `shareContexts` sends them, also without a change. */
    shareAgain: () => {
      isShareDue = true;
    },
    /** What the bridge has of the contexts that were sent last. Null if nothing says so. */
    confirmed: Effect.suspend((): Effect.Effect<RegisteredThreads | null> =>
      link === null ? Effect.succeed(null) : link.to.confirmed,
    ),
    setPageOpen: Effect.fnUntraced(function* (open: boolean) {
      isPageOpen = open;
      if (!open) return rest?.stopTimer();
      if (!isStarted) {
        isStarted = true;
        runFork(run);
        return;
      }
      if (rest?.ending.status === "offline" && rest.ending.next !== "manual") rest.wake("retry");
      yield* shareContexts;
    }),
    askAgain: Effect.sync(() => {
      if (rest === null) return;
      mayAsk = true;
      rest.wake("click");
    }),
    reconnect: Effect.sync(() => {
      if (rest?.ending.status === "offline") rest.wake("click");
    }),
    release: Effect.gen(function* () {
      if (!isStarted) return;
      const ending = approval("pairing_ended");
      lose(ending);
      if (link !== null) yield* link.to.release;
      yield* closeLink;
      if (rest === null) return;
      rest.stopTimer();
      rest = { ...rest, ending };
      yield* showApproval({ status: "approval", step: "pairing_ended" });
    }),
  };
});
export type SessionConnection = Effect.Success<ReturnType<typeof makeSessionConnection>>;
