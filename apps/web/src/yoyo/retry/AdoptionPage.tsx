import type { AdoptionStep } from "@t3tools/yoyo-link/retry";
import { T, useGT, Var } from "gt-react";

import { StateActions } from "../states/StatePage";
import { ModuleTitle } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { AdoptionSlab } from "./AdoptionSlab";
import type { SessionPageProps } from "./RetryModule";
import { RetryTop } from "./RetryTop";
import { adoptionSteps } from "./retryView";
import { useAdoption } from "./useAdoption";

/** An adoption that has stopped before its end. The bridge says which ways lead on. */
export function AdoptionPage(props: SessionPageProps) {
  const gt = useGT();
  const { session, shown, view, retryWrites: writes, actions, conversation } = props;
  const adopting = useAdoption(props);
  const state = session.adoption?.state;
  const checkout = view.contexts.repositories
    .flatMap(({ checkouts }) => checkouts)
    .find(({ checkoutId }) => checkoutId === shown.project.checkoutId);
  const branch =
    checkout?.branch ?? gt({ context: "instead of the name of a branch" })`the current code`;
  return (
    <>
      <RetryTop {...props} back={<T>Another round</T>}>
        {state === "resumable" ? (
          <>
            <ModuleTitle>
              <T>The adoption stopped halfway</T>
            </ModuleTitle>
            <p data-yoyo="lead">
              <T>Your code was not changed yet.</T>
            </p>
          </>
        ) : (
          <>
            <ModuleTitle>
              <T>It isn't clear whether the changes are in your code</T>
            </ModuleTitle>
            <p data-yoyo="lead">
              {state === "uncertain" ? (
                <T>
                  Look at <Var>{branch}</Var> first. Neither choice changes your files.
                </T>
              ) : (
                <T>
                  Look at <Var>{branch}</Var> first. This page can't tell how to go on.
                </T>
              )}
            </p>
          </>
        )}
      </RetryTop>
      {adopting.look === null ? (
        <div data-yoyo="below-fork">
          <StateActions>
            {adoptionSteps(session).map((kind, index) =>
              kind === "adopt" ? null : (
                <YoyoButton
                  key={kind}
                  look={index === 0 ? "primary" : "ghost"}
                  disabled={!writes.canWrite}
                  onClick={() => adopting.ask(adopting.stepOf(kind))}
                >
                  <StepName kind={kind} />
                </YoyoButton>
              ),
            )}
            <YoyoButton
              look="text"
              onClick={() => actions.openConversation({ thread: conversation.threadId })}
            >
              <T>Open conversation</T>
            </YoyoButton>
          </StateActions>
        </div>
      ) : (
        <AdoptionSlab adopting={adopting} />
      )}
    </>
  );
}

function StepName({ kind }: { readonly kind: Exclude<AdoptionStep, "adopt"> }) {
  switch (kind) {
    case "resume":
      return <T context="goes on with an adoption that has stopped">Continue</T>;
    case "cancel":
      return <T>Cancel</T>;
    case "finalize":
      return <T>They are in, keep them</T>;
    case "abandon":
      return <T>They don't count, end this</T>;
    case "cleanup":
      return <T>Clean up again</T>;
  }
}
