import { msg, T, useMessages } from "gt-react";

import type { ApprovalStep } from "../connection/model";
import { YoyoButton } from "../ui/YoyoButton";
import { BackButton } from "./BackButton";
import { StateActions, StatePage } from "./StatePage";

type RefusedStep = Exclude<ApprovalStep, "waiting" | "queued">;

const REFUSED: Record<RefusedStep, string> = {
  declined: msg("The request was not allowed."),
  timed_out: msg("Nobody answered the request in time."),
  dialog_failed: msg("macOS could not show the request."),
  capacity: msg(
    "Too many windows are connected. Disconnect them with the companion's disconnect command first.",
  ),
  companion_restarted: msg("The companion restarted, so this window needs a new approval."),
  pairing_ended: msg("The approval of this window ended, so it needs a new one."),
};

export function ApprovalState(props: {
  readonly step: ApprovalStep;
  readonly code: string | null;
  readonly askAgain: () => void;
  readonly backToApp: () => void;
}) {
  const m = useMessages();
  const { step } = props;
  if (step === "waiting" || step === "queued") {
    return (
      <StatePage line="asking" title={<T>Allow this window to connect</T>}>
        <p data-yoyo="lead">
          {step === "waiting" ? (
            <T>Check that both codes match.</T>
          ) : (
            <T>Another window is asking first.</T>
          )}
        </p>
        {props.code === null ? null : <p data-yoyo="code">{props.code}</p>}
        <StateActions>
          <BackButton onClick={props.backToApp} />
        </StateActions>
      </StatePage>
    );
  }
  return (
    <StatePage line="quiet" title={<T>Not connected yet</T>}>
      <p data-yoyo="lead">{m(REFUSED[step])}</p>
      <StateActions>
        <YoyoButton look="ink" onClick={props.askAgain}>
          <T>Ask again</T>
        </YoyoButton>
        <BackButton onClick={props.backToApp} />
      </StateActions>
    </StatePage>
  );
}
