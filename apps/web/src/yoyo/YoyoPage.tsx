import { AppearancePopover } from "./appearance/AppearancePopover";
import { isHubFirstUse, type YoyoSessionState } from "./connection/model";
import type { YoyoModule } from "./shell/modules";
import { YoyoShell } from "./shell/YoyoShell";
import { ApprovalState } from "./states/ApprovalState";
import { ConnectingState, StartingState } from "./states/ConnectingState";
import { FirstUseState } from "./states/FirstUseState";
import { ModuleState } from "./states/ModuleState";
import { OfflineState } from "./states/OfflineState";
import { OlderT3State } from "./states/OlderT3State";

export { YOYO_MODULES, type YoyoModule } from "./shell/modules";

export interface YoyoPageProps {
  readonly supported: boolean;
  /** Null while the page is not supported, because no session exists then. */
  readonly state: YoyoSessionState | null;
  readonly view: YoyoModule;
  readonly actions: {
    readonly selectView: (view: YoyoModule) => void;
    readonly askAgain: () => void;
    readonly reconnect: () => void;
    readonly turnOnHub: () => Promise<void>;
    readonly backToApp: () => void;
  };
}

/** The whole page from its state. The route connects it to the session. */
export function YoyoPage({ supported, state, view, actions }: YoyoPageProps) {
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
        <SessionState state={connected} view={view} actions={actions} />
      )}
    </YoyoShell>
  );
}

function SessionState({
  state,
  view,
  actions,
}: Pick<YoyoPageProps, "view" | "actions"> & { readonly state: YoyoSessionState }) {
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
      return (
        <OfflineState
          since={state.since}
          reason={state.reason}
          reconnect={actions.reconnect}
          backToApp={actions.backToApp}
        />
      );
    case "ready":
    case "reconnecting":
      return view === "hub" && isHubFirstUse(state.view.hub) ? (
        <FirstUseState turnOnHub={actions.turnOnHub} />
      ) : (
        <ModuleState key={view} view={view} hub={state.view.hub} />
      );
  }
}
