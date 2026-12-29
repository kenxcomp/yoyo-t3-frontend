import type { YoyoGroupsSummary, YoyoHubSummary } from "../connection/model";
import type { ModuleContext } from "../modulePlace";
import { ModuleState } from "../states/ModuleState";

export interface GroupsModuleProps extends ModuleContext {
  /** Null until they were read once. */
  readonly groups: YoyoGroupsSummary | null;
  readonly hub: YoyoHubSummary;
  readonly turnOnHub: () => Promise<void>;
}

export function GroupsModule(_props: GroupsModuleProps) {
  return <ModuleState view="groups" />;
}
