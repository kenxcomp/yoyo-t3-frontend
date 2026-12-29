import type { RetrySession } from "@t3tools/yoyo-link/retry";
import { Plural, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { StateActions } from "../states/StatePage";
import { PlaceLine } from "../target/TargetChooser";
import { Dots, glyphDots } from "../ui/dots";
import { ModuleTitle } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { AdoptionSlab } from "./AdoptionSlab";
import { useCandidateName } from "./CandidateLane";
import type { SessionPageProps } from "./RetryModule";
import { adoptionSteps, optionOf } from "./retryView";
import { useAdoption } from "./useAdoption";

const GLYPH_SIZE = 44;

const isAdopted = ({ outcome, adoption }: RetrySession) =>
  outcome === "merged" || (outcome === "selected" && adoption?.state === "adopted");

/** What has become of a retry. */
export function EndedPage(props: SessionPageProps) {
  const { session, shown, conversation, actions, retryWrites: writes } = props;
  const nameOf = useCandidateName(session, props);
  const adopting = useAdoption(props);
  const winner = session.candidates.find(({ candidateId }) => candidateId === session.winnerId);
  const name = winner === undefined ? null : nameOf(winner);
  // The text below says which model it was.
  const option = winner === undefined ? "" : optionOf(winner);
  const isDone = name !== null && session.outcome !== "all_rejected";
  const canCleanUp = adoptionSteps(session).includes("cleanup");
  return (
    <>
      <div data-yoyo="state enter retry-ended">
        <Dots
          width={GLYPH_SIZE}
          height={GLYPH_SIZE}
          dots={glyphDots({
            kind: isDone && session.outcome !== "cancelled" ? "done" : "off",
            x: GLYPH_SIZE / 2,
            y: GLYPH_SIZE / 2,
            pitch: 8.8,
            r: 3.3,
            tone: "ink",
          })}
        />
        <div data-yoyo="ended-place">
          <PlaceLine shown={shown} />
        </div>
        <ModuleTitle>
          <EndedTitle session={session} name={name} option={option} />
        </ModuleTitle>
        <EndedLead session={session} model={winner?.model === null ? null : name} />
        {adopting.look === null ? (
          <StateActions>
            <YoyoButton
              look="ghost"
              onClick={() => actions.openConversation({ thread: conversation.threadId })}
            >
              <T>Back to the conversation</T>
            </YoyoButton>
            {canCleanUp ? (
              <YoyoButton
                look="ghost"
                disabled={!writes.canWrite}
                onClick={() => adopting.ask(adopting.stepOf("cleanup"))}
              >
                <T>Clean up again</T>
              </YoyoButton>
            ) : null}
            <YoyoButton
              look="text"
              onClick={() => actions.go("retry", { thread: conversation.threadId, part: "new" })}
            >
              <T>Start over</T>
            </YoyoButton>
          </StateActions>
        ) : null}
      </div>
      <AdoptionSlab adopting={adopting} />
    </>
  );
}

function EndedTitle(props: {
  readonly session: RetrySession;
  readonly name: string | null;
  readonly option: string;
}) {
  const gt = useGT();
  const { session, name, option } = props;
  if (session.outcome === "all_rejected") return <T>No result was adopted</T>;
  if (session.outcome === "cancelled") return <T>This retry was cancelled</T>;
  if (name !== null && isAdopted(session)) {
    return (
      <T>
        <Var>{option === "" ? name : gt`Option ${{ letter: option }}`}</Var> adopted
      </T>
    );
  }
  return name !== null && session.outcome === "selected" ? (
    <T>
      <Var>{name}</Var> chosen
    </T>
  ) : (
    <T>This retry has ended</T>
  );
}

function EndedLead(props: { readonly session: RetrySession; readonly model: string | null }) {
  const { session, model } = props;
  if (!isAdopted(session)) {
    return session.outcome === "selected" ? (
      <Lead>
        <T>Your code was not changed.</T>
      </Lead>
    ) : null;
  }
  const cleanup = session.adoption?.cleanup ?? null;
  const left = cleanup?.retained.length ?? 0;
  return (
    <Lead>
      {model === null ? (
        <T>The changes are in your current code.</T>
      ) : (
        <T>
          The changes are in your current code. <Var>{model}</Var> made them.
        </T>
      )}{" "}
      {cleanup?.state === "incomplete" ? (
        <T>
          <Plural n={left} one={<>1 copy couldn't be removed.</>}>
            <Var>{left}</Var> copies couldn't be removed.
          </Plural>
        </T>
      ) : session.candidates.length < 2 ? null : cleanup?.state === "complete" ? (
        <T>The others were removed.</T>
      ) : (
        <T>The others are kept.</T>
      )}
    </Lead>
  );
}

const Lead = ({ children }: { readonly children: ReactNode }) => <p data-yoyo="lead">{children}</p>;
