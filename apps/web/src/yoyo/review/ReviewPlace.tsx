import { T } from "gt-react";

import { PlaceLine, TargetChooser } from "../target/TargetChooser";
import { BackLink } from "../ui/BackLink";
import { useTimes } from "../ui/useTimes";
import type { ReviewPageProps } from "./ReviewModule";

/** What the review is about. A session of a scope belongs to no project. */
export function ReviewPlace(props: ReviewPageProps & { readonly isBelow?: boolean }) {
  const times = useTimes();
  const { review, shown, place } = props;
  const { session } = review;
  const isStart = props.isBelow !== true && place.part === null;
  const line =
    session?.scoped === true ? (
      <p data-yoyo="place">{session.scopeLabel}</p>
    ) : isStart ? (
      <TargetChooser projects={props.projects} shown={shown} choose={props.targetActions.choose} />
    ) : (
      <PlaceLine shown={shown} />
    );
  if (session === null || review.isLastNight || props.isBelow === true) return line;
  return (
    <div data-yoyo="place-line">
      {line}
      <span>{times.full(session.enabledAt)}</span>
    </div>
  );
}

/** Goes back to the start of the review. */
export function BackToReview(props: Pick<ReviewPageProps, "shown" | "actions">) {
  const thread = props.shown.conversation?.threadId ?? null;
  return (
    <BackLink onClick={() => props.actions.go("review", { thread })}>
      <T context="the page with the decisions">Review</T>
    </BackLink>
  );
}
