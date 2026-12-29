import { T, useMessages } from "gt-react";

import { whyNotSent } from "../states/sendingCopy";
import { StateActions } from "../states/StatePage";
import { StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { RetryPageProps } from "./RetryModule";
import type { Planning } from "./usePlan";

/** Why a click has planned nothing, or that its answer is still open. */
export function PlanStatus(props: RetryPageProps & { readonly planning: Planning }) {
  const m = useMessages();
  const { planning, retryWrites: writes } = props;
  const { refusal, found } = planning;
  // The write itself says so while it is open here.
  if (writes.isPlanOpen && writes.writing.open === undefined) {
    return (
      <StatusText>
        <p>
          <T>Checking the result…</T>
        </p>
      </StatusText>
    );
  }
  if (planning.isRunning) {
    return (
      <StatusText>
        <p>
          <T>Preparing the copies…</T>
        </p>
      </StatusText>
    );
  }
  if (planning.isAwaited && writes.writing.open === undefined) {
    return (
      <StatusText>
        <p>
          {found === null ? (
            <T>No record of this retry was found. Try again if you need to.</T>
          ) : (
            <T>The retry was prepared after all.</T>
          )}
        </p>
        {found === null ? null : (
          <StateActions>
            <YoyoButton look="ink" onClick={() => planning.open(found)}>
              <T>Go to this retry</T>
            </YoyoButton>
          </StateActions>
        )}
      </StatusText>
    );
  }
  if (refusal === null) return null;
  return (
    <StatusText>
      <p>
        {refusal.status === "blocked" ? (
          m(whyNotSent({ status: "blocked", gate: refusal.gate }, "retry"))
        ) : refusal.status === "working" ? (
          <T>The conversation is working. Wait until it stops.</T>
        ) : (
          <T>This Mac couldn't note the retry, so nothing was sent.</T>
        )}
      </p>
    </StatusText>
  );
}
