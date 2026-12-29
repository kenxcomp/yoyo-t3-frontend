import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
  type OrchestrationV2RunStatus,
  ThreadId,
} from "@t3tools/contracts";
import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentThreadShells } from "../../state/threads";
import * as BrowserAttempts from "../delivery/browserAttempts";
import type { CleanupTask, Delivery, Submission } from "../delivery/delivery";
import * as T3ThreadAccess from "../delivery/t3ThreadAccess";
import type { ConversationTarget } from "../modulePlace";
import * as BrowserTransport from "./browserTransport";
import * as LocalState from "./localState";
import type { YoyoSessionState } from "./model";
import { makeYoyoSession, type YoyoSession } from "./session";

const PUBLISH_FACTS_EVERY_MS = 45_000;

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
  yield* SubscriptionRef.changes(session.deliveries.state).pipe(
    Stream.runForEach((deliveries) =>
      Effect.sync(() => appAtomRegistry.set(yoyoDeliveriesAtom, deliveries)),
    ),
    Effect.forkScoped,
  );
  yield* SubscriptionRef.changes(session.state).pipe(
    Stream.runForEach((state) =>
      Effect.sync(() => appAtomRegistry.set(yoyoSessionStateAtom, state)),
    ),
  );
}).pipe(
  Effect.provide(
    Layer.mergeAll(
      BrowserTransport.layer,
      LocalState.layer,
      T3ThreadAccess.layer,
      BrowserAttempts.layer,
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
};

export function useYoyoSession() {
  return { state: useAtomValue(yoyoSessionStateAtom), actions: yoyoActions };
}

export const useYoyoDeliveries = (): ReadonlyMap<string, Delivery> =>
  useAtomValue(yoyoDeliveriesAtom);

const OPEN_RUNS: ReadonlySet<OrchestrationV2RunStatus> = new Set(
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
);
const HUB_IDLE_ATOM = Atom.make(false).pipe(Atom.withLabel("yoyo-hub-working:none"));

const hubWorkingAtom = Atom.family((threadId: string) =>
  Atom.make((get) => {
    const environmentId = get(localEnvironmentIdAtom);
    if (environmentId === null) return false;
    const thread = get(
      environmentThreadShells.threadShellAtom({ environmentId, threadId: ThreadId.make(threadId) }),
    );
    if (thread === null) return false;
    const latest = thread.latestRun?.status;
    return threadRuntimeIsActive(thread.runtime) || (latest !== undefined && OPEN_RUNS.has(latest));
  }).pipe(Atom.withLabel(`yoyo-hub-working:${threadId}`)),
);

/** Whether the hub's conversation has an active or queued run. Its button enables itself. */
export const useHubWorking = (threadId: string | null): boolean =>
  useAtomValue(threadId === null ? HUB_IDLE_ATOM : hubWorkingAtom(threadId));

export interface YoyoFactsTarget {
  readonly checkoutId: string;
  readonly threadId: string;
}

const NO_THREAD_ATOM = Atom.make(null).pipe(Atom.withLabel("yoyo-facts-thread:none"));

/**
 * Keeps the facts of one thread fresh in the bridge while a module needs them. The runs are read
 * for every post, and the models of the catalog at most every 4 minutes.
 */
export function useYoyoFacts(
  target: YoyoFactsTarget | null,
): "pending" | "published" | "unavailable" {
  const checkoutId = target?.checkoutId ?? null;
  const threadId = target?.threadId ?? null;
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const instanceId = useAtomValue(yoyoSessionStateAtom, (state) =>
    state.status === "ready" ? state.view.instanceId : null,
  );
  // Without a reader the thread would be loaded again for every post.
  useAtomMount(
    environmentId === null || threadId === null
      ? NO_THREAD_ATOM
      : LocalState.localThreadAtom(environmentId, threadId),
  );
  const key = JSON.stringify([instanceId, checkoutId, threadId]);
  const [last, setLast] = useState<{
    readonly key: string;
    readonly result: "published" | "unavailable";
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer posts the facts to the bridge while this component is mounted
  useEffect(() => {
    if (instanceId === null || checkoutId === null || threadId === null) return;
    let isActive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = async () => {
      const result = await yoyoActions.publishFacts({ checkoutId, threadId });
      if (!isActive) return;
      setLast({ key, result });
      timer = setTimeout(() => void publish(), PUBLISH_FACTS_EVERY_MS);
    };
    void publish();
    return () => {
      isActive = false;
      clearTimeout(timer);
    };
  }, [key, instanceId, checkoutId, threadId]);

  return last?.key === key ? last.result : "pending";
}
