import { useAtomValue } from "@effect/atom-react";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";

import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import {
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
  useNewThreadHandler,
} from "../hooks/useHandleNewThread";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { buildThreadRouteParams } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import type { YoyoSessionState } from "./connection/model";
import { useHubWorking, useYoyoDeliveries, type useYoyoSession } from "./connection/runtime";
import type { ConversationTarget, ModuleContext } from "./modulePlace";
import { placeOfSearch, yoyoSearch } from "./modulePlaceSearch";
import { openHubDraft, showMissingProject } from "./openHubDraft";
import { openThread, showNoConversation } from "./openThread";
import type { YoyoModule } from "./shell/modules";
import { showsSetupCommand } from "./setup/setupReason";
import { useSetupCommand } from "./setup/useSetupCommand";
import { type ModuleTarget, type ShownPlace, wantedTargets } from "./target/target";
import { type TargetActionsOfSession, useTargets } from "./target/useTargets";
import { useYoyoSupported } from "./useYoyoSupported";
import { YoyoPage } from "./YoyoPage";

const STARTING: YoyoSessionState = { status: "starting" };

export type YoyoRouteConnection = Pick<ReturnType<typeof useYoyoSession>, "state"> & {
  readonly actions: Pick<
    ReturnType<typeof useYoyoSession>["actions"],
    | "setPageOpen"
    | "askAgain"
    | "reconnect"
    | "refreshHub"
    | "refreshGroups"
    | "watchModule"
    | "conversationOf"
    | "prepareAnswer"
    | "submit"
    | "checkAgain"
    | "lookAgain"
    | "lookAtCleanup"
    | "startCleanup"
    | "enableInstruction"
    | keyof TargetActionsOfSession
  >;
};

/** The hub runs on this machine, so its conversation starts in a project of this machine. */
function readLocalProjectRef() {
  const localEnvironmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  return resolveDefaultProjectRef(
    readProjects().filter((project) => project.environmentId === localEnvironmentId),
    useUiStateStore.getState().projectOrder,
    readLastUsedProjectKey(),
  );
}

/** On a reload the page is there before the local server has told its version. */
function useVersionPending(): boolean {
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const serverConfigs = useServerConfigs();
  return (
    window.desktopBridge !== undefined &&
    isMacPlatform(navigator.platform) &&
    (localEnvironmentId === null || !serverConfigs.has(localEnvironmentId))
  );
}

/** What all modules need beside the state of the session. */
function useModules(
  { state, actions }: YoyoRouteConnection,
  wanted: ReadonlyArray<ModuleTarget>,
  postFacts: () => void,
): ModuleContext {
  const search = useSearch({ from: "/_chat/yoyo" });
  const router = useRouter();
  const navigate = useNavigate();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const shells = useQuietThreadShells();
  const deliveries = useYoyoDeliveries();
  const view = "view" in state ? state.view : null;
  const hubWorking = useHubWorking(view?.hub.data?.registration.threadId ?? null);
  const titles = new Map(
    shells
      .filter((shell) => shell.environmentId === environmentId)
      .map((shell) => [String(shell.id), shell.title.trim()]),
  );
  const names = new Map(
    view?.contexts.repositories.map(({ repositoryId, name }) => [repositoryId, name]),
  );

  const openConversation = async (target: ConversationTarget) => {
    const { href } = router.state.location;
    const thread =
      "thread" in target ? target.thread : await actions.conversationOf(target).catch(() => null);
    if (thread === null) return showNoConversation();
    await openThread({
      target: thread,
      environmentId,
      navigate: (ref) => {
        // Whoever left the page while it waited is not pulled away from the new place.
        if (router.state.location.href !== href) return;
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
      },
    });
  };

  return {
    place: placeOfSearch(search),
    deliveries,
    hubWorking,
    threadTitle: (threadId) => titles.get(threadId) || null,
    repositoryName: (repositoryId) => names.get(repositoryId) ?? null,
    actions: {
      go: (next, place) => void navigate({ to: "/yoyo", search: yoyoSearch(next, place) }),
      openConversation: (target) => void openConversation(target),
      refresh: () => {
        if (search.view === "hub") void actions.refreshHub();
        else if (search.view === "groups") void actions.refreshGroups();
        else {
          void actions.refreshTargets(wanted);
          // Without the facts a read finds neither the rounds nor the models.
          postFacts();
        }
      },
      prepareAnswer: actions.prepareAnswer,
      submit: actions.submit,
      checkAgain: actions.checkAgain,
      lookAgain: (key) => void actions.lookAgain(key),
      lookAtCleanup: actions.lookAtCleanup,
      startCleanup: actions.startCleanup,
    },
  };
}

const NO_TARGETS: ReadonlyArray<ModuleTarget> = [];

const targetsOf = (
  view: YoyoModule,
  place: ShownPlace | null,
  part: string | undefined,
): ReadonlyArray<ModuleTarget> =>
  place === null ? NO_TARGETS : wantedTargets({ module: view, place, part: part ?? null });

/** Tells the session, which outlives the page, whether it is open and what is seen. */
function useWatchedModule(
  supported: boolean,
  view: YoyoModule,
  wanted: ReadonlyArray<ModuleTarget>,
  connection: YoyoRouteConnection,
) {
  const { state, actions } = connection;
  const setPageOpen = useEffectEvent((open: boolean) => void actions.setPageOpen(open));
  const watch = useEffectEvent((module: "hub" | "groups" | null) => {
    void actions.watchModule(module);
    // The groups name the hub's questions, and only the hub says whether it is turned on.
    if (module === "groups") void actions.refreshHub();
  });
  const watchTargets = useEffectEvent(
    (targets: ReadonlyArray<ModuleTarget>) => void actions.watchTargets(targets),
  );
  /** They say who is the lead of a group, and which tasks it has. */
  const readGroups = useEffectEvent(() => void actions.refreshGroups());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session is not a part of React
  useEffect(() => {
    if (!supported) return;
    setPageOpen(true);
    return () => setPageOpen(false);
  }, [supported]);

  const module = view === "hub" || view === "groups" ? view : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the visibility and the focus of the window
  useEffect(() => {
    if (!supported) return;
    const follow = () => watch(document.visibilityState === "visible" ? module : null);
    follow();
    document.addEventListener("visibilitychange", follow);
    window.addEventListener("focus", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("focus", follow);
      watch(null);
    };
  }, [supported, module]);

  const hasTarget = module === null;
  // A read before the connection is ready finds nothing, and nothing would repeat it.
  const instanceId = state.status === "ready" ? state.view.instanceId : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the connection, and the visibility and the focus of the window
  useEffect(() => {
    if (!supported || !hasTarget || instanceId === null) return;
    const follow = () => {
      if (document.visibilityState === "visible") readGroups();
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    window.addEventListener("focus", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("focus", follow);
    };
  }, [supported, hasTarget, instanceId]);

  // Every render has a new list, and each call reads the targets again.
  const [seen, setSeen] = useState(wanted);
  if (JSON.stringify(seen) !== JSON.stringify(wanted)) setSeen(wanted);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session reads what is seen, and only while the window is
  useEffect(() => {
    if (!supported) return;
    const follow = () => watchTargets(document.visibilityState === "visible" ? seen : NO_TARGETS);
    follow();
    document.addEventListener("visibilitychange", follow);
    window.addEventListener("focus", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("focus", follow);
      watchTargets(NO_TARGETS);
    };
  }, [supported, seen]);
}

export function YoyoRoute({ connection }: { readonly connection: YoyoRouteConnection }) {
  const { view, part } = useSearch({ from: "/_chat/yoyo" });
  const router = useRouter();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const startThread = useNewThreadHandler();
  const supported = useYoyoSupported();
  const versionPending = useVersionPending();
  const { targets, postFacts } = useTargets(connection);
  const wanted = targetsOf(view, targets.shown, part);
  const modules = useModules(connection, wanted, postFacts);
  useWatchedModule(supported, view, wanted, connection);
  const { state, actions } = connection;
  const setupCommand = useSetupCommand(supported && showsSetupCommand(state));

  const turnOnHub = async () => {
    const projectRef = readLocalProjectRef();
    if (projectRef === null) return showMissingProject();
    const { href } = router.state.location;
    await openHubDraft({
      instruction: actions.enableInstruction,
      projectRef,
      // Whoever left the page while it waited is not pulled away from the new place.
      startThread: (ref, options) =>
        router.state.location.href === href ? startThread(ref, options) : Promise.resolve(null),
    });
  };

  return (
    <YoyoPage
      supported={supported || versionPending}
      state={supported ? state : versionPending ? STARTING : null}
      view={view}
      modules={modules}
      targets={targets}
      setupCommand={setupCommand}
      actions={{
        selectView: (next) => void navigate({ to: "/yoyo", search: yoyoSearch(next) }),
        askAgain: () => void actions.askAgain(),
        reconnect: () => void actions.reconnect(),
        turnOnHub,
        backToApp: () => void navigateToMainApp(),
      }}
    />
  );
}
