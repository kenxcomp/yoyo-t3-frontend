import { Plural, T, useGT, Var } from "gt-react";
import { useState } from "react";

import { StateActions } from "../states/StatePage";
import { ConfirmSlab } from "../ui/ConfirmSlab";
import { ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { useCandidateName } from "./CandidateLane";
import { Candidates } from "./Candidates";
import type { SessionPageProps } from "./RetryModule";
import { RetryTop } from "./RetryTop";
import { isHidden } from "./retryView";
import { StartStatus } from "./StartStatus";
import { useStart } from "./useStart";

export function RunningPage(props: SessionPageProps) {
  const { session, conversation, retryWrites: writes, actions } = props;
  const { candidates } = session;
  const starting = useStart(props);
  const [isAsking, setAsking] = useState(false);
  const count = candidates.length;
  const waiting = candidates.filter(({ status }) => status === "pending").length;
  const phase = starting.delivery?.phase.status;
  const isPartly = waiting > 0 && phase === "partly";
  const canGoOn =
    isPartly ||
    (waiting > 0 &&
      (starting.canEnterAgain ||
        phase === "not_sent" ||
        phase === "refused_now" ||
        phase === "not_recorded"));
  const hasStopped = !conversation.isWorking && !starting.isUnderWay && !starting.isBusy;
  return (
    <>
      <RetryTop {...props} back={<T>Another round</T>}>
        <ModuleTitle>
          <T>
            <Plural n={count} one={<>1 model is trying again</>}>
              <Var>{count}</Var> models are trying again
            </Plural>
          </T>
        </ModuleTitle>
        <p data-yoyo="lead">
          <T>You can do something else. The results appear here.</T>
        </p>
      </RetryTop>
      <StartStatus starting={starting} />
      {isPartly ? (
        <StatusText>
          <p>
            <T>
              <Plural n={waiting} one={<>1 was not started.</>}>
                <Var>{waiting}</Var> were not started.
              </Plural>
            </T>
          </p>
        </StatusText>
      ) : null}
      {hasStopped ? (
        <StatusText>
          <p>
            <T>
              The conversation has stopped. Some models may not have been started, and results may
              not appear any more.
            </T>
          </p>
        </StatusText>
      ) : null}
      <Candidates {...props} />
      {isAsking ? (
        <ConfirmSlab
          text={
            <>
              <p>
                <T>Models that have started go on. You can stop them in their conversations.</T>
              </p>
              <CandidateLinks {...props} />
            </>
          }
          back={<T context="Yoyo page: button that leads to the page before">Back</T>}
          confirm={<T>Cancel this retry</T>}
          canConfirm={writes.canWrite}
          onBack={() => setAsking(false)}
          onConfirm={() =>
            writes.change({
              action: "session.close",
              params: { sessionId: session.sessionId, outcome: "cancelled", winnerId: null },
            })
          }
        />
      ) : (
        <div data-yoyo="below-fork">
          <StateActions>
            {canGoOn ? (
              <YoyoButton
                look="primary"
                disabled={!starting.canStart || !writes.canWrite}
                aria-busy={starting.isBusy}
                onClick={starting.start}
              >
                <T>Start the rest</T>
              </YoyoButton>
            ) : null}
            {hasStopped ? (
              <YoyoButton
                look={canGoOn ? "ghost" : "ink"}
                onClick={() => actions.openConversation({ thread: conversation.threadId })}
              >
                <T>Open conversation</T>
              </YoyoButton>
            ) : null}
            <YoyoButton
              look={canGoOn || hasStopped ? "text" : "ghost"}
              disabled={!writes.canWrite}
              onClick={() => setAsking(true)}
            >
              <T>Cancel this retry</T>
            </YoyoButton>
          </StateActions>
        </div>
      )}
    </>
  );
}

/** The conversations of the models. They would say who works on what in a hidden retry. */
function CandidateLinks(props: SessionPageProps) {
  const gt = useGT();
  const { session, actions } = props;
  const nameOf = useCandidateName(session, props);
  if (isHidden(session)) return null;
  const known = session.candidates.flatMap((candidate) =>
    candidate.status === "running" && candidate.threadId !== null
      ? [{ id: candidate.candidateId, thread: candidate.threadId, name: nameOf(candidate) }]
      : [],
  );
  if (known.length === 0) return null;
  return (
    <div data-yoyo="actions">
      {known.map(({ id, thread, name }) => (
        <YoyoButton
          key={id}
          look="text"
          aria-label={gt`Go to the conversation of ${{ name }}`}
          onClick={() => actions.openConversation({ thread })}
        >
          {name}
        </YoyoButton>
      ))}
    </div>
  );
}
