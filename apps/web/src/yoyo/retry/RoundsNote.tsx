import { T, useMessages } from "gt-react";

import { StateActions } from "../states/StatePage";
import { NO_ROUNDS } from "../target/WriteStatus";
import { StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { RoundsState } from "./retryView";

/** Why a page can't say anything about the rounds. */
export function RoundsNote(props: {
  readonly state: Exclude<RoundsState, "known">;
  readonly onRetry?: () => void;
}) {
  const m = useMessages();
  const { state, onRetry } = props;
  return (
    <StatusText>
      <p>
        {state === "waiting" ? (
          m(NO_ROUNDS)
        ) : (
          <T>The rounds of this conversation can't be read right now.</T>
        )}
      </p>
      {state === "waiting" || onRetry === undefined ? null : (
        <StateActions>
          <YoyoButton look="ink" onClick={onRetry}>
            <T>Try again</T>
          </YoyoButton>
        </StateActions>
      )}
    </StatusText>
  );
}
