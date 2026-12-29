import { T, useMessages } from "gt-react";

import { PhaseText } from "../hub/PhaseText";
import { StateActions } from "../states/StatePage";
import { StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { Starting } from "./useStart";

/** How far the message of a retry is. */
export function StartStatus({ starting }: { readonly starting: Starting }) {
  const m = useMessages();
  const { delivery, problem } = starting;
  const status = delivery?.phase.status;
  return (
    <StatusText>
      {delivery === null ? null : <PhaseText delivery={delivery} />}
      {problem === null ? null : <p>{m(problem)}</p>}
      {status === "unknown" ? (
        <StateActions>
          <YoyoButton look="ink" disabled={starting.isBusy} onClick={starting.checkAgain}>
            <T>Check again</T>
          </YoyoButton>
        </StateActions>
      ) : null}
      {status === "slow" ? (
        <StateActions>
          <YoyoButton look="ink" onClick={starting.lookAgain}>
            <T>Look again</T>
          </YoyoButton>
        </StateActions>
      ) : null}
    </StatusText>
  );
}
