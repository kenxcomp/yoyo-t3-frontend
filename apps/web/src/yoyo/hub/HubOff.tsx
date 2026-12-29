import type { BridgeHub } from "@t3tools/yoyo-link/hub";
import { T } from "gt-react";
import type { ReactNode } from "react";

import type { ModuleActions } from "../modulePlace";
import { FirstUseState } from "../states/FirstUseState";
import { StateActions, StatePage } from "../states/StatePage";
import { TurnOnHubButton } from "../states/TurnOnHubButton";
import { YoyoButton } from "../ui/YoyoButton";
import { WaitingInConversations } from "./HubLists";

/** The page while no hub collects the questions, or while it can't be read. */
export function HubOff(props: {
  readonly page: "never" | "retired" | "unreadable" | "incomplete";
  readonly data: BridgeHub | null;
  readonly turnOnHub: () => Promise<void>;
  readonly actions: Pick<ModuleActions, "refresh" | "openConversation">;
}) {
  const { page, actions } = props;
  return (
    <>
      {page === "never" ? (
        <FirstUseState turnOnHub={props.turnOnHub} />
      ) : page === "retired" ? (
        <StatePage line="quiet" title={<T>The hub is closed</T>}>
          <StateActions>
            <TurnOnHubButton turnOnHub={props.turnOnHub} />
          </StateActions>
        </StatePage>
      ) : (
        <ReadAgain
          title={
            page === "unreadable" ? (
              <T>The hub can't be read right now.</T>
            ) : (
              <T>This list is incomplete.</T>
            )
          }
          refresh={actions.refresh}
        />
      )}
      <WaitingInConversations
        decisions={props.data?.groupDecisions ?? []}
        openConversation={actions.openConversation}
      />
    </>
  );
}

function ReadAgain(props: { readonly title: ReactNode; readonly refresh: () => void }) {
  return (
    <StatePage line="quiet" title={props.title}>
      <StateActions>
        <YoyoButton look="ink" onClick={props.refresh}>
          <T>Try again</T>
        </YoyoButton>
      </StateActions>
    </StatePage>
  );
}
