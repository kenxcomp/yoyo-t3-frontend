import { T, useGT, Var } from "gt-react";
import { useId, useState } from "react";

import type { CandidateFiles } from "../target/targetContext";
import { ConfirmSlab } from "../ui/ConfirmSlab";
import { GlassSlab } from "../ui/GlassSlab";
import { ModuleTitle } from "../ui/ModuleFrame";
import { RadioGroup } from "../ui/RadioGroup";
import { YoyoButton } from "../ui/YoyoButton";
import { AdoptionSlab } from "./AdoptionSlab";
import { CandidateGlyph, CandidateState, Elapsed, useCandidateName } from "./CandidateLane";
import { Changes } from "./Changes";
import { Fork } from "./Fork";
import type { SessionPageProps } from "./RetryModule";
import { useWinner } from "./retryMemory";
import { RetryTop, FolderNote } from "./RetryTop";
import { isHidden } from "./retryView";
import { useAdoption } from "./useAdoption";

interface OpenChanges {
  readonly candidateId: string;
  /** Null if they can't be read. */
  readonly files: CandidateFiles | "loading" | null;
}

/** Every model has ended. The user takes one result, or none. */
export function ResultsPage(props: SessionPageProps) {
  const gt = useGT();
  const id = useId();
  const { session, conversation, shown, retryWrites: writes, targetActions } = props;
  const { candidates, sessionId } = session;
  const nameOf = useCandidateName(session, props);
  const [chosen, choose] = useWinner(sessionId);
  const [changes, setChanges] = useState<OpenChanges | null>(null);
  const [isClosing, setClosing] = useState(false);
  const adopting = useAdoption(props);
  const hidden = isHidden(session);
  const isReadonly = session.mode === "readonly";
  const completed = candidates.filter(({ status }) => status === "completed");
  const winner = completed.find(({ candidateId }) => candidateId === chosen) ?? null;
  const isAdopting = adopting.look !== null;

  const look = (candidateId: string) => {
    setChanges({ candidateId, files: "loading" });
    const target = {
      module: "retry",
      checkoutId: shown.project.checkoutId,
      threadId: conversation.threadId,
    } as const;
    void targetActions
      .loadFiles({ target, sessionId, candidateId })
      .catch(() => null)
      .then((files) =>
        // The user can have gone on to another result in the meantime.
        setChanges((now) => (now?.candidateId === candidateId ? { candidateId, files } : now)),
      );
  };
  const adopt = () => {
    if (winner === null) return;
    const winnerId = winner.candidateId;
    if (isReadonly) {
      writes.change({
        action: "session.close",
        params: { sessionId, outcome: "selected", winnerId },
      });
      return;
    }
    setChanges(null);
    adopting.ask({ kind: "adopt", sessionId, winnerId, keepOthers: true });
  };

  return (
    <>
      <RetryTop {...props} back={<T>Start over</T>}>
        <ModuleTitle>
          <ResultsTitle count={completed.length} />
        </ModuleTitle>
      </RetryTop>
      {isAdopting ? <FolderNote shown={shown} conversation={conversation} /> : null}
      <Fork
        branches={candidates.map(({ candidateId }) =>
          candidateId === winner?.candidateId ? "on" : "off",
        )}
      >
        <RadioGroup
          label={gt`Results`}
          look="results"
          optionLook="lane"
          chosen={winner?.candidateId ?? null}
          isDisabled={isAdopting || isClosing || writes.writing.isBusy}
          onChoose={(candidateId) => {
            choose(() => candidateId);
            if (changes !== null) look(candidateId);
          }}
          options={candidates.map((candidate, index) => ({
            value: candidate.candidateId,
            name: nameOf(candidate),
            describedBy: `${id}-${index}`,
            isDisabled: candidate.status !== "completed",
            content: (
              <>
                <CandidateGlyph
                  status={candidate.status}
                  isChosen={candidate.candidateId === winner?.candidateId}
                />
                <span id={`${id}-${index}`}>
                  <span>{nameOf(candidate)}</span>
                  {hidden || candidate.summary === "" ? null : <small>{candidate.summary}</small>}
                </span>
                <small>
                  {candidate.status === "completed" ? (
                    <Elapsed ms={candidate.elapsedMs} />
                  ) : (
                    <CandidateState status={candidate.status} />
                  )}
                </small>
              </>
            ),
          }))}
        />
      </Fork>
      {hidden ? (
        <p data-yoyo="slab-below">
          <T>The notes appear when the models are revealed.</T>
        </p>
      ) : null}
      {isAdopting ? (
        <AdoptionSlab adopting={adopting} />
      ) : isClosing ? (
        <ConfirmSlab
          text={
            <p>
              <T>End this retry without adopting a result? The copies stay on the disk.</T>
            </p>
          }
          back={<T context="Yoyo page: button that leads to the page before">Back</T>}
          confirm={<T context="ends a retry without a result">End it</T>}
          canConfirm={writes.canWrite}
          onBack={() => setClosing(false)}
          onConfirm={() =>
            writes.change(
              {
                action: "session.close",
                params: { sessionId, outcome: "all_rejected", winnerId: null },
              },
              () => setClosing(false),
            )
          }
        />
      ) : (
        <GlassSlab aura>
          <div data-yoyo="slab-line">
            <YoyoButton
              look="text"
              disabled={winner === null}
              aria-expanded={changes !== null}
              onClick={() => {
                if (changes !== null) setChanges(null);
                else if (winner !== null) look(winner.candidateId);
              }}
            >
              {changes === null ? <T>See changes</T> : <T>Hide changes</T>}
            </YoyoButton>
            <YoyoButton look="text" disabled={!writes.canWrite} onClick={() => setClosing(true)}>
              <T>None of them</T>
            </YoyoButton>
            <YoyoButton
              look="primary"
              disabled={
                winner === null ||
                !writes.canWrite ||
                (!isReadonly && (winner.diff.state === "unavailable" || conversation.isWorking))
              }
              onClick={adopt}
            >
              {winner === null ? (
                <T>Choose one first</T>
              ) : isReadonly ? (
                <T>Choose this one</T>
              ) : (
                <T>
                  Adopt <Var>{nameOf(winner)}</Var>
                </T>
              )}
            </YoyoButton>
          </div>
        </GlassSlab>
      )}
      {winner !== null && changes === null && winner.diff.state === "unavailable" ? (
        <p data-yoyo="slab-below">
          <T>The changes can't be read</T>
        </p>
      ) : null}
      {winner === null || changes === null ? null : (
        <Changes
          key={winner.candidateId}
          session={session}
          candidate={winner}
          files={changes.files}
          openConversation={props.actions.openConversation}
        />
      )}
    </>
  );
}

function ResultsTitle({ count }: { readonly count: number }) {
  if (count === 0) return <T>No model has finished</T>;
  if (count === 1) return <T>The result is ready. Do you want to use it?</T>;
  return (
    <T>
      <Var>{count}</Var> results are ready. Which one do you want?
    </T>
  );
}
