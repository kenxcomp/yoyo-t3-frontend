import { T } from "gt-react";
import { useState } from "react";

import { YoyoButton } from "../ui/YoyoButton";

export function TurnOnHubButton(props: { readonly turnOnHub: () => Promise<void> }) {
  const [turningOn, setTurningOn] = useState(false);
  const turnOn = () => {
    // A second click would open a second conversation.
    if (turningOn) return;
    setTurningOn(true);
    const done = () => setTurningOn(false);
    void props.turnOnHub().then(done, done);
  };
  return (
    <YoyoButton look="primary" aria-busy={turningOn} onClick={turnOn}>
      <T>Turn on the hub</T>
    </YoyoButton>
  );
}
