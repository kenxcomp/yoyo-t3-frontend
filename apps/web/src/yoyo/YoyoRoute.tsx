import { useAtomValue } from "@effect/atom-react";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { useNavigateToMainApp } from "../components/sidebar/mainAppLocation";
import {
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
  useNewThreadHandler,
} from "../hooks/useHandleNewThread";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, useServerConfigs } from "../state/entities";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useUiStateStore } from "../uiStateStore";
import type { YoyoSessionState } from "./connection/model";
import { MODULE_START, type ModuleContext } from "./modulePlace";
import { openHubDraft, showMissingProject } from "./openHubDraft";
import { useYoyoSupported } from "./useYoyoSupported";
import { YoyoPage } from "./YoyoPage";

const NOT_BUILT = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
} as const;
/** Stands in until the route connects the modules to the session. */
const NO_MODULES: ModuleContext = {
  place: MODULE_START,
  deliveries: new Map(),
  hubWorking: false,
  threadTitle: () => null,
  repositoryName: () => null,
  actions: {
    go: () => {},
    openConversation: () => {},
    refresh: () => {},
    prepareAnswer: async () => NOT_BUILT,
    submit: async () => NOT_BUILT,
    checkAgain: async () => NOT_BUILT,
    lookAgain: () => {},
    lookAtCleanup: async () => NOT_BUILT,
    startCleanup: async () => {},
  },
};
const STARTING: YoyoSessionState = { status: "starting" };

export interface YoyoRouteConnection {
  readonly state: YoyoSessionState;
  readonly setPageOpen: (open: boolean) => void;
  readonly askAgain: () => void;
  readonly reconnect: () => void;
  readonly refreshHub: () => void;
  readonly enableInstruction: () => Promise<string>;
}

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

export function YoyoRoute({ connection }: { readonly connection: YoyoRouteConnection }) {
  const { view } = useSearch({ from: "/_chat/yoyo" });
  const router = useRouter();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const startThread = useNewThreadHandler();
  const supported = useYoyoSupported();
  const versionPending = useVersionPending();

  const setPageOpen = useEffectEvent((open: boolean) => connection.setPageOpen(open));
  const refreshHub = useEffectEvent(() => connection.refreshHub());
  // The user may have turned the hub on in the conversation that this page opened.
  const refreshKnownHub = useEffectEvent(() => {
    if (connection.state.status === "ready") connection.refreshHub();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the session, which outlives the page, whether the page is open and seen
  useEffect(() => {
    if (!supported) return;
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") refreshHub();
    };
    setPageOpen(true);
    refreshKnownHub();
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("focus", refreshIfVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("focus", refreshIfVisible);
      setPageOpen(false);
    };
  }, [supported]);

  const turnOnHub = async () => {
    const projectRef = readLocalProjectRef();
    if (projectRef === null) return showMissingProject();
    const { href } = router.state.location;
    await openHubDraft({
      instruction: connection.enableInstruction,
      projectRef,
      // Whoever left the page while it waited is not pulled away from the new place.
      startThread: (ref, options) =>
        router.state.location.href === href ? startThread(ref, options) : Promise.resolve(null),
    });
  };

  return (
    <YoyoPage
      supported={supported || versionPending}
      state={supported ? connection.state : versionPending ? STARTING : null}
      view={view}
      modules={NO_MODULES}
      actions={{
        selectView: (next) => void navigate({ to: "/yoyo", search: { view: next } }),
        askAgain: connection.askAgain,
        reconnect: connection.reconnect,
        turnOnHub,
        backToApp: () => void navigateToMainApp(),
      }}
    />
  );
}
