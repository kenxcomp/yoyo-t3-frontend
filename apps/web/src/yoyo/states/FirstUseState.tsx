import { T } from "gt-react";
import { useState } from "react";

import { YoyoButton } from "../ui/YoyoButton";
import { StateActions, StatePage } from "./StatePage";

export function FirstUseState(props: { readonly turnOnHub: () => Promise<void> }) {
  const [turningOn, setTurningOn] = useState(false);
  const turnOn = () => {
    // A second click would open a second conversation.
    if (turningOn) return;
    setTurningOn(true);
    const done = () => setTurningOn(false);
    void props.turnOnHub().then(done, done);
  };
  return (
    <StatePage line="quiet" title={<T>All your projects in one place</T>}>
      <p data-yoyo="lead">
        <T>Decisions that need you line up here, one at a time.</T>
      </p>
      <StateActions>
        <YoyoButton look="primary" aria-busy={turningOn} onClick={turnOn}>
          <T>Turn on the hub</T>
        </YoyoButton>
      </StateActions>
    </StatePage>
  );
}
