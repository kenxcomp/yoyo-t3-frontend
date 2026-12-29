import { T } from "gt-react";

import { isHubFirstUse, type YoyoHubSummary } from "../connection/model";
import type { ModuleContext } from "../modulePlace";
import { FirstUseState } from "../states/FirstUseState";
import { ModuleState } from "../states/ModuleState";

export interface HubModuleProps extends ModuleContext {
  readonly hub: YoyoHubSummary;
  readonly turnOnHub: () => Promise<void>;
}

export function HubModule(props: HubModuleProps) {
  return isHubFirstUse(props.hub) ? (
    <FirstUseState turnOnHub={props.turnOnHub} />
  ) : (
    <>
      <ModuleState view="hub" />
      <p data-yoyo="lead">
        <T>The hub can't be read right now.</T>
      </p>
    </>
  );
}
