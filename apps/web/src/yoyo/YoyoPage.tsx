import { AppearancePopover } from "./appearance/AppearancePopover";
import type { YoyoSessionState } from "./connection/model";
import { GroupsModule } from "./groups/GroupsModule";
import { HubMemoryProvider } from "./hub/hubMemory";
import { HubModule } from "./hub/HubModule";
import type { ModuleContext } from "./modulePlace";
import { ModelsModule } from "./models/ModelsModule";
import { RetryModule } from "./retry/RetryModule";
import { ReviewModule } from "./review/ReviewModule";
import type { YoyoModule } from "./shell/modules";
import type { SetupCommand } from "./setup/setupCommand";
import { isSetupReason } from "./setup/setupReason";
import { YoyoShell } from "./shell/YoyoShell";
import { ApprovalState } from "./states/ApprovalState";
import { ConnectingState, StartingState } from "./states/ConnectingState";
import { OfflineState } from "./states/OfflineState";
import { OlderT3State } from "./states/OlderT3State";
import { type SetupCause, SetupState } from "./states/SetupState";
import type { TargetContext } from "./target/targetContext";

export { YOYO_MODULES, type YoyoModule } from "./shell/modules";

export interface YoyoPageProps {
  readonly supported: boolean;
  /** Null while the page is not supported, because no session exists then. */
  readonly state: YoyoSessionState | null;
  readonly view: YoyoModule;
  /** What every module needs beside the state of the session. */
  readonly modules: ModuleContext;
  /** What review, retry and models need beside that. */
  readonly targets: TargetContext;
  /** Null while it is not known yet. */
  readonly setupCommand: SetupCommand | null;
  readonly actions: {
    readonly selectView: (view: YoyoModule) => void;
    readonly askAgain: () => void;
    readonly reconnect: () => void;
    readonly turnOnHub: () => Promise<void>;
    readonly backToApp: () => void;
  };
}

/** The whole page from its state. The route connects it to the session. */
export function YoyoPage(props: YoyoPageProps) {
  const { supported, state, view, modules, targets, setupCommand, actions } = props;
  const connected = supported ? state : null;
  return (
    <YoyoShell
      active={connected === null || connected.status === "offline" ? null : view}
      onSelect={actions.selectView}
      tools={<AppearancePopover />}
    >
      {connected === null ? (
        <OlderT3State backToApp={actions.backToApp} />
      ) : (
        <HubMemoryProvider>
          <SessionState
            state={connected}
            view={view}
            modules={modules}
            targets={targets}
            setupCommand={setupCommand}
            actions={actions}
          />
        </HubMemoryProvider>
      )}
    </YoyoShell>
  );
}

function DisconnectedState({
  state,
  setupCommand,
  actions,
}: Pick<YoyoPageProps, "setupCommand" | "actions"> & {
  readonly state: Extract<YoyoSessionState, { readonly status: "offline" }>;
}) {
  const { reason, since, wasConnected } = state;
  const setup = (cause: SetupCause) => (
    <SetupState
      cause={cause}
      command={setupCommand}
      reconnect={actions.reconnect}
      backToApp={actions.backToApp}
    />
  );
  if (isSetupReason(reason)) return setup(reason);
  if (reason === "companion_missing" && !wasConnected) return setup("first_use");
  return (
    <OfflineState
      since={since}
      reason={reason}
      setupCommand={setupCommand}
      reconnect={actions.reconnect}
      backToApp={actions.backToApp}
    />
  );
}

function SessionState({
  state,
  view,
  modules,
  targets,
  setupCommand,
  actions,
}: Pick<YoyoPageProps, "view" | "modules" | "targets" | "setupCommand" | "actions"> & {
  readonly state: YoyoSessionState;
}) {
  switch (state.status) {
    case "starting":
      return <StartingState />;
    case "approval":
      return (
        <ApprovalState
          step={state.step}
          code={state.code}
          askAgain={actions.askAgain}
          backToApp={actions.backToApp}
        />
      );
    case "connecting":
      return <ConnectingState />;
    case "offline":
      return <DisconnectedState state={state} setupCommand={setupCommand} actions={actions} />;
    case "ready":
    case "reconnecting":
      switch (view) {
        case "hub":
          return <HubModule {...modules} hub={state.view.hub} turnOnHub={actions.turnOnHub} />;
        case "groups":
          return (
            <GroupsModule
              {...modules}
              groups={state.view.groups}
              hub={state.view.hub}
              turnOnHub={actions.turnOnHub}
            />
          );
        case "review":
          return <ReviewModule {...modules} {...targets} view={state.view} />;
        case "retry":
          return <RetryModule {...modules} {...targets} view={state.view} />;
        case "models":
          return <ModelsModule {...modules} {...targets} view={state.view} />;
      }
  }
}
