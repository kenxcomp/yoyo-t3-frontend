import { T } from "gt-react";

import { StateActions, StatePage } from "./StatePage";
import { TurnOnHubButton } from "./TurnOnHubButton";

export function FirstUseState(props: { readonly turnOnHub: () => Promise<void> }) {
  return (
    <StatePage line="quiet" title={<T>All your projects in one place</T>}>
      <p data-yoyo="lead">
        <T>Decisions that need you line up here, one at a time.</T>
      </p>
      <StateActions>
        <TurnOnHubButton turnOnHub={props.turnOnHub} />
      </StateActions>
    </StatePage>
  );
}
