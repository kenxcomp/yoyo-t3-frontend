import { T } from "gt-react";

import { BackButton } from "./BackButton";
import { StateActions, StatePage } from "./StatePage";

export function OlderT3State(props: { readonly backToApp: () => void }) {
  return (
    <StatePage line="quiet" title={<T>Needs T3 Code 0.1.17 or newer</T>}>
      <p data-yoyo="lead">
        <T>The web panels keep working until then.</T>
      </p>
      <StateActions>
        <BackButton onClick={props.backToApp} />
      </StateActions>
    </StatePage>
  );
}
