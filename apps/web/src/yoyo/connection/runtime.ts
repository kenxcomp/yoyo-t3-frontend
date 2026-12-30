import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentThreadShells } from "../../state/threads";
import * as BrowserAttempts from "../delivery/browserAttempts";
import type { CleanupTask, Delivery, Submission } from "../delivery/delivery";
import * as T3ThreadAccess from "../delivery/t3ThreadAccess";
import type { ConversationTarget } from "../modulePlace";
import * as BrowserPlanRows from "../retry/browserPlanRows";
import type { PlanEnd } from "../retry/planOpen";
import type { RetryPlan, StartRequest } from "../retry/planRetry";
import type { LocalRound } from "../retry/retryView";
import type { LocalThread, ModuleTarget, ReviewTarget } from "../target/target";
import type { FilesRequest } from "../target/targetContext";
import type { AdoptionRequest, OpenWrite, WriteModule, WriteRequest } from "../writes/write";
import * as BrowserTransport from "./browserTransport";
import * as LocalState from "./localState";
import { isThreadWorking, localRoundsAtom, localThreadsAtom, NO_ROUNDS_ATOM } from "./localThreads";
import type { FactsState, PublishedFacts, YoyoSessionState } from "./model";
import { makeYoyoSession, type YoyoSession } from "./session";

const PUBLISH_FACTS_EVERY_MS = 45_000;
/** The page can't show the rounds before the bridge has them. T3 may still load them. */
const PUBLISH_AGAIN_AFTER_MS = 5_000;
/** The return to a window can give two events, and a click in it one more. */
const FACTS_ARE_FRESH_FOR_MS = 5_000;

/** The state of the one session of this window. It never has a secret. */
const yoyoSessionStateAtom = Atom.make<YoyoSessionState>({ status: "starting" }).pipe(
  Atom.keepAlive,
  Atom.withLabel("yoyo-session-state"),
);

const NO_DELIVERIES: ReadonlyMap<string, Delivery> = new Map();
const yoyoDeliveriesAtom = Atom.make(NO_DELIVERIES).pipe(
  Atom.keepAlive,
  Atom.withLabel("yoyo-deliveries"),
);

const NO_WRITES: ReadonlyMap<WriteModule, OpenWrite> = new Map();
const yoyoWritesAtom = Atom.make(NO_WRITES).pipe(Atom.keepAlive, Atom.withLabel("yoyo-writes"));

const NO_PLANS: ReadonlySet<string> = new Set();
const yoyoPlansAtom = Atom.make(NO_PLANS).pipe(Atom.keepAlive, Atom.withLabel("yoyo-open-plans"));

const yoyoUnansweredPlansAtom = Atom.make(NO_PLANS).pipe(
  Atom.keepAlive,
  Atom.withLabel("yoyo-unanswered-plans"),
);

const NO_ENDS: ReadonlyMap<string, PlanEnd> = new Map();
const yoyoSettledPlansAtom = Atom.make(NO_ENDS).pipe(
  Atom.keepAlive,
  Atom.withLabel("yoyo-settled-plans"),
);

/** Shows a state of the session to React. */
const mirror = <A>(from: SubscriptionRef.SubscriptionRef<A>, to: Atom.Writable<A>) =>
  SubscriptionRef.changes(from).pipe(
    Stream.runForEach((value) => Effect.sync(() => appAtomRegistry.set(to, value))),
  );

const made = Deferred.makeUnsafe<YoyoSession>();
let isMade = false;

const keepSession = Effect.gen(function* () {
  const session = yield* makeYoyoSession;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  // `pagehide` gives no time to wait, so the release must run inside the event.
  window.addEventListener("pagehide", () => {
    runFork(session.release);
  });
  yield* Deferred.succeed(made, session);
  yield* Effect.forkScoped(mirror(session.deliveries.state, yoyoDeliveriesAtom));
  yield* Effect.forkScoped(mirror(session.writes.state, yoyoWritesAtom));
  yield* Effect.forkScoped(mirror(session.retryPlans.open, yoyoPlansAtom));
  yield* Effect.forkScoped(mirror(session.retryPlans.unanswered, yoyoUnansweredPlansAtom));
  yield* Effect.forkScoped(mirror(session.retryPlans.settled, yoyoSettledPlansAtom));
  yield* mirror(session.state, yoyoSessionStateAtom);
}).pipe(
  Effect.provide(
    Layer.mergeAll(
      BrowserTransport.layer,
      LocalState.layer,
      T3ThreadAccess.layer,
      BrowserAttempts.layer,
      BrowserPlanRows.layer,
    ),
  ),
  Effect.scoped,
);

/** Yoyo's first use makes the session. It then lives until the renderer ends. */
const inSession = <A, E>(run: (session: YoyoSession) => Effect.Effect<A, E>): Promise<A> => {
  if (!isMade) {
    isMade = true;
    Effect.runFork(keepSession);
  }
  return Effect.runPromise(Deferred.await(made).pipe(Effect.flatMap(run)));
};

/** A rejected promise has a `YoyoRequestError`. */
const yoyoActions = {
  setPageOpen: (open: boolean) => inSession((session) => session.setPageOpen(open)),
  askAgain: () => inSession((session) => session.askAgain),
  reconnect: () => inSession((session) => session.reconnect),
  refreshHub: () => inSession((session) => session.refreshHub),
  refreshGroups: () => inSession((session) => session.refreshGroups),
  watchModule: (module: "hub" | "groups" | null) =>
    inSession((session) => session.watchModule(module)),
  conversationOf: (target: ConversationTarget) =>
    inSession((session) => session.conversationOf(target)),
  prepareAnswer: (item: HubItem, answer: HubAnswer) =>
    inSession((session) => session.deliveries.prepareAnswer(item, answer)),
  submit: (submission: Submission) => inSession((session) => session.deliveries.submit(submission)),
  checkAgain: (key: string) => inSession((session) => session.deliveries.checkAgain(key)),
  lookAgain: (key: string) => inSession((session) => session.deliveries.lookAgain(key)),
  lookAtCleanup: (task: CleanupTask) => inSession((session) => session.wrapUp.look(task)),
  startCleanup: (...given: Parameters<YoyoSession["wrapUp"]["start"]>) =>
    inSession((session) => session.wrapUp.start(...given)),
  enableInstruction: () => inSession((session) => session.enableInstruction),
  publishFacts: (target: YoyoFactsTarget) => inSession((session) => session.publishFacts(target)),
  operation: (operationId: string) => inSession((session) => session.operation(operationId)),
  watchTargets: (targets: ReadonlyArray<ModuleTarget>) =>
    inSession((session) => session.watchTargets(targets)),
  refreshTargets: (targets: ReadonlyArray<ModuleTarget>) =>
    inSession((session) => session.refreshTargets(targets)),
  write: (request: WriteRequest) => inSession((session) => session.writes.write(request)),
  lookAtWrite: (module: WriteModule) => inSession((session) => session.writes.lookAgain(module)),
  prepareAdoption: (request: AdoptionRequest) =>
    inSession((session) => session.writes.prepareAdoption(request)),
  planRetry: (plan: RetryPlan) => inSession((session) => session.retryPlans.plan(plan)),
  lookAtPlan: (threadId: string) => inSession((session) => session.retryPlans.lookAgain(threadId)),
  startRetry: (request: StartRequest) => inSession((session) => session.retryPlans.start(request)),
  loadUses: (target: ReviewTarget, offset: number) =>
    inSession((session) => session.readUses(target, offset)),
  loadFiles: (request: FilesRequest) => inSession((session) => session.readFiles(request)),
};

export function useYoyoSession() {
  return { state: useAtomValue(yoyoSessionStateAtom), actions: yoyoActions };
}

export const useYoyoDeliveries = (): ReadonlyMap<string, Delivery> =>
  useAtomValue(yoyoDeliveriesAtom);

/** The writes of review, retry and models that have not ended. */
export const useYoyoWrites = (): ReadonlyMap<WriteModule, OpenWrite> =>
  useAtomValue(yoyoWritesAtom);

/** The conversations with a plan of a retry whose outcome is not known. */
export const useOpenRetryPlans = (): ReadonlySet<string> => useAtomValue(yoyoPlansAtom);

/** Those of them whose look has ended without an answer. */
export const useUnansweredRetryPlans = (): ReadonlySet<string> =>
  useAtomValue(yoyoUnansweredPlansAtom);

/** How the last plan of a conversation has been settled in this window. */
export const useSettledRetryPlans = (): ReadonlyMap<string, PlanEnd> =>
  useAtomValue(yoyoSettledPlansAtom);

/** The conversations of this machine, as T3 lists them. */
export const useLocalThreads = (): ReadonlyArray<LocalThread> => useAtomValue(localThreadsAtom);

/** The user's messages of one conversation from T3's own copy, by run ID. */
export const useLocalRounds = (threadId: string | null): ReadonlyMap<string, LocalRound> =>
  useAtomValue(threadId === null ? NO_ROUNDS_ATOM : localRoundsAtom(threadId));

const HUB_IDLE_ATOM = Atom.make(false).pipe(Atom.withLabel("yoyo-hub-working:none"));

const hubWorkingAtom = Atom.family((threadId: string) =>
  Atom.make((get) => {
    const environmentId = get(localEnvironmentIdAtom);
    if (environmentId === null) return false;
    const thread = get(
      environmentThreadShells.threadShellAtom({ environmentId, threadId: ThreadId.make(threadId) }),
    );
    return thread !== null && isThreadWorking(thread);
  }).pipe(Atom.withLabel(`yoyo-hub-working:${threadId}`)),
);

/** Whether the hub's conversation has an active or queued run. Its button enables itself. */
export const useHubWorking = (threadId: string | null): boolean =>
  useAtomValue(threadId === null ? HUB_IDLE_ATOM : hubWorkingAtom(threadId));

export interface YoyoFactsTarget {
  readonly checkoutId: string;
  readonly threadId: string;
}

interface FactsConnection {
  readonly state: YoyoSessionState;
  readonly actions: Pick<typeof yoyoActions, "publishFacts">;
}

const NO_THREAD_ATOM = Atom.make(null).pipe(Atom.withLabel("yoyo-facts-thread:none"));

/**
 * Keeps the facts of one thread fresh in the bridge while a module needs them. The runs are read
 * for every post, and the models of the catalog at most every 4 minutes. A window in the background
 * can miss its timer for longer than the bridge keeps the rounds, so its return posts them too.
 */
export function useYoyoFacts(
  { state, actions }: FactsConnection,
  target: YoyoFactsTarget | null,
): {
  readonly facts: FactsState;
  /** Posts them now, unless a post is under way. */
  readonly post: () => void;
} {
  const checkoutId = target?.checkoutId ?? null;
  const threadId = target?.threadId ?? null;
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const instanceId = state.status === "ready" ? state.view.instanceId : null;
  const publishFacts = useEffectEvent((facts: YoyoFactsTarget) => actions.publishFacts(facts));
  // Without a reader the thread would be loaded again for every post.
  useAtomMount(
    environmentId === null || threadId === null
      ? NO_THREAD_ATOM
      : LocalState.localThreadAtom(environmentId, threadId),
  );
  const key = JSON.stringify([instanceId, checkoutId, threadId]);
  const [last, setLast] = useState<{
    readonly key: string;
    readonly result: PublishedFacts;
  } | null>(null);
  const poster = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer and the return to the window post the facts to the bridge while this component is mounted
  useEffect(() => {
    if (instanceId === null || checkoutId === null || threadId === null) return;
    let isActive = true;
    let isPosting = false;
    let postedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = async () => {
      if (isPosting) return;
      isPosting = true;
      clearTimeout(timer);
      postedAt = Date.now();
      const result = await publishFacts({ checkoutId, threadId });
      isPosting = false;
      if (!isActive) return;
      setLast({ key, result });
      const isMissing = result === "catalog_only" || result === "unavailable";
      const delay = isMissing ? PUBLISH_AGAIN_AFTER_MS : PUBLISH_FACTS_EVERY_MS;
      timer = setTimeout(() => void publish(), delay);
    };
    const follow = () => {
      const isFresh = Date.now() - postedAt < FACTS_ARE_FRESH_FOR_MS;
      if (document.visibilityState === "visible" && !isFresh) void publish();
    };
    void publish();
    poster.current = () => void publish();
    document.addEventListener("visibilitychange", follow);
    window.addEventListener("focus", follow);
    return () => {
      isActive = false;
      poster.current = null;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("focus", follow);
    };
  }, [key, instanceId, checkoutId, threadId]);

  return {
    facts: last?.key === key ? last.result : "pending",
    post: () => poster.current?.(),
  };
}
