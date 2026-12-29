import { T, useMessages } from "gt-react";

import { whyNotSent } from "../states/sendingCopy";
import { StateActions } from "../states/StatePage";
import { isSaid, UNKNOWN, WriteStatus } from "../target/WriteStatus";
import { StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { WriteOutcome } from "../writes/write";
import { OpenPlanStatus } from "./OpenPlanStatus";
import type { PlanEnd } from "./planOpen";
import type { RetryPageProps } from "./RetryModule";
import type { Planning } from "./usePlan";

const NOTHING = () => undefined;

/** Whether the module says it already. Its last click can also be about something else. */
const isSaidByModule = (outcome: WriteOutcome | null, end: PlanEnd | null) =>
  isSaid(outcome) &&
  (end === null || (end.is === "ended" ? end.outcome === outcome : end.is === outcome?.status));

/** What has become of a plan whose answer was lost. */
function EndStatus({ planning }: { readonly planning: Planning }) {
  const m = useMessages();
  const { end } = planning;
  if (end?.is === "ended" && isSaid(end.outcome)) {
    const { outcome } = end;
    return (
      <WriteStatus writing={{ open: undefined, outcome, isBusy: false, lookAgain: NOTHING }} />
    );
  }
  return (
    <StatusText>
      <p>
        {end?.is === "session" ? (
          <T>The retry was prepared after all.</T>
        ) : end?.is === "no_record" ? (
          <T>No record of this retry was found. Try again if you need to.</T>
        ) : (
          m(UNKNOWN)
        )}
      </p>
      {end?.is === "session" ? (
        <StateActions>
          <YoyoButton look="ink" onClick={() => planning.open(end.sessionId)}>
            <T>Go to this retry</T>
          </YoyoButton>
        </StateActions>
      ) : null}
    </StatusText>
  );
}

/** Why a click has planned nothing, or that its answer is still open. */
export function PlanStatus(props: RetryPageProps & { readonly planning: Planning }) {
  const m = useMessages();
  const { planning, retryWrites: writes } = props;
  const { refusal } = planning;
  if (writes.isPlanOpen && writes.writing.open?.action !== "session.plan") {
    return <OpenPlanStatus {...props} />;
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
  if ((planning.isAwaited || planning.end !== null) && writes.writing.open === undefined) {
    return isSaidByModule(writes.writing.outcome, planning.end) ? null : (
      <EndStatus planning={planning} />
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
