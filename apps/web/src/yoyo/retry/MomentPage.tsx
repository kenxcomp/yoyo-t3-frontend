import { T } from "gt-react";
import { useState } from "react";

import { TargetChooser } from "../target/TargetChooser";
import { ModuleTitle } from "../ui/ModuleFrame";
import { MomentActions } from "./MomentActions";
import { OpenPlanStatus } from "./OpenPlanStatus";
import type { RetryStart } from "./planRetry";
import type { RetryPageProps } from "./RetryModule";
import { useRetryForm } from "./retryMemory";
import { FolderNote } from "./RetryTop";
import { RoundsNote } from "./RoundsNote";
import { firstStart, momentOf, type RetryView, ROUNDS_SHOWN, roundWindow } from "./retryView";
import { SavedMoments } from "./SavedMoments";
import { SessionLists } from "./SessionLists";
import { Timeline } from "./Timeline";

/** The end of a window that has this round, or the present one if it has it already. */
const windowWith = (retry: RetryView, last: string | null, runId: string | null) => {
  const { shown } = roundWindow(retry.rounds, last);
  const index = retry.rounds.findIndex((round) => round.runId === runId);
  if (index < 0 || shown.some((round) => round.runId === runId)) return last;
  return retry.rounds[Math.max(index, ROUNDS_SHOWN - 1)]?.runId ?? null;
};

/** The start of a retry: which round, or which saved moment. */
export function MomentPage(props: RetryPageProps) {
  const { retry, conversation, shown } = props;
  const [form, change] = useRetryForm(conversation.threadId);
  const [removing, setRemoving] = useState<string | null>(null);
  const moment =
    (form.start === null ? null : momentOf(retry, form.start)) ??
    momentOf(retry, firstStart(retry));
  const choose = (start: RetryStart, runId: string | null) => {
    change({ start, last: windowWith(retry, form.last, runId) });
    setRemoving(null);
  };

  return (
    <>
      <div data-yoyo="frame-top enter">
        <div data-yoyo="start-place">
          <TargetChooser
            projects={props.projects}
            shown={shown}
            choose={props.targetActions.choose}
          />
        </div>
        <ModuleTitle>
          <T>Which round do you want to go back to?</T>
        </ModuleTitle>
        {moment === null ? null : (
          <p data-yoyo="lead">
            {moment.code === "restores" ? (
              <T>The code goes back to the moment you saved. Your present changes are kept.</T>
            ) : (
              <T>
                Repeats the request of this round. The new conversations get a summary, and the code
                starts as it is now.
              </T>
            )}
          </p>
        )}
      </div>
      {retry.roundsState === "known" ? null : (
        <RoundsNote state={retry.roundsState} onRetry={props.actions.refresh} />
      )}
      <FolderNote shown={shown} conversation={conversation} />
      {retry.rounds.length === 0 ? null : (
        <Timeline
          retry={retry}
          moment={moment}
          last={form.last}
          onLook={(last) => change({ last })}
          onChoose={choose}
        />
      )}
      {moment === null ? null : (
        <MomentActions
          {...props}
          moment={moment}
          isRemoving={moment.snapshot !== null && removing === moment.snapshot.snapshotId}
          setRemoving={setRemoving}
        />
      )}
      <OpenPlanStatus {...props} />
      <SavedMoments moments={retry.moments} onChoose={choose} />
      <SessionLists {...props} />
    </>
  );
}
