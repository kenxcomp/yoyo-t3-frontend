import { T, useGT } from "gt-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import type { ReviewSummary } from "../connection/model";
import { StateActions } from "../states/StatePage";
import { reviewPart } from "../target/target";
import { shownRead, placeKey } from "../target/shownRead";
import { TargetChooser } from "../target/TargetChooser";
import type { TargetModuleProps } from "../target/targetContext";
import { FocusAfterLoading, NoProject, TargetNotices } from "../target/TargetNotices";
import { WriteStatus } from "../target/WriteStatus";
import { ModuleFrame, ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { CategoryPage } from "./CategoryPage";
import { MinePage } from "./MinePage";
import { PatrolPage } from "./PatrolPage";
import { ReviewPlace } from "./ReviewPlace";
import { EarlierSessions } from "./ReviewRows";
import { reviewView, type ReviewView } from "./reviewView";
import { RulesPage } from "./RulesPage";
import { NO_DECISIONS, Tally } from "./Tally";
import { type ReviewWrites, useReviewWrites } from "./useReviewWrites";

import "./review.css";

/** What every page of the review gets. */
export interface ReviewPageProps extends TargetModuleProps {
  readonly shown: NonNullable<TargetModuleProps["shown"]>;
  readonly review: ReviewView;
  readonly reviewWrites: ReviewWrites;
  /** An ISO time that follows the clock. */
  readonly now: string;
}

export function ReviewModule(props: TargetModuleProps) {
  const { shown, place } = props;
  const key = placeKey(place, shown);
  return (
    <ModuleFrame place={key}>
      {shown === null ? <NoProject /> : <ReviewContent key={key} {...props} shown={shown} />}
    </ModuleFrame>
  );
}

type Uses = ReviewView["rules"][number]["uses"];

function ReviewContent(props: TargetModuleProps & Pick<ReviewPageProps, "shown">) {
  const gt = useGT();
  const { shown, place, view, targetActions } = props;
  const now = useNowMinute();
  const read = shownRead("review", view, shown, place);
  const writes = useReviewWrites(props, read);
  const [opened, setOpened] = useState<string | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const [moreUses, setMoreUses] = useState<
    ReadonlyArray<{ readonly offset: number; readonly items: Uses }>
  >([]);

  if (read === null) {
    return (
      <div data-yoyo="state">
        <Tally blocks={NO_DECISIONS} label={gt`Connecting`} />
        <div data-yoyo="state-place">
          <TargetChooser projects={props.projects} shown={shown} choose={targetActions.choose} />
        </div>
        <FocusAfterLoading />
      </div>
    );
  }
  // A new category must not replace the one that the user reads.
  const isStillOpen = (key: string | null) =>
    read.data?.shown?.detail.categories.some((row) => row.category === key && !row.confirmed);
  const review = reviewView({
    review: read,
    now: Date.parse(now),
    wanted: opened ?? (isStillOpen(kept) === true ? kept : null),
    moreUses,
  });
  const shownKey = review.shown?.category ?? null;
  if (shownKey !== kept) setKept(shownKey);

  const page = { ...props, review, reviewWrites: writes, now };
  return (
    <>
      <ReviewContentPage
        {...page}
        target={read}
        open={setOpened}
        addUses={(offset, items) => setMoreUses((before) => [...before, { offset, items }])}
      />
      <TargetNotices
        shown={shown}
        dispatcher={writes.dispatcher}
        needsConversation={review.page !== "unreadable"}
        choose={targetActions.choose}
      />
      <WriteStatus writing={writes.writing} />
      {writes.isGlobalLeft ? (
        <StatusText>
          <p>
            <T>The rule for all projects still applies.</T>
          </p>
        </StatusText>
      ) : null}
    </>
  );
}

function ReviewContentPage(
  props: ReviewPageProps & {
    readonly target: ReviewSummary;
    readonly open: (category: string | null) => void;
    readonly addUses: (offset: number, items: Uses) => void;
  },
) {
  const { review, target, targetActions, addUses } = props;
  const { page } = reviewPart(props.place.part);
  if (review.page === "unreadable") return <Unreadable {...props} />;
  if (page === "rules" && review.rulesState !== "off") {
    const from = review.moreUsesFrom;
    const loadMore = async () => {
      if (from === null) return;
      const page = await targetActions.loadUses(target.target, from).catch(() => null);
      if (page !== null) addUses(from, page.items);
    };
    return <RulesPage {...props} loadMore={loadMore} />;
  }
  if (page === "patrol" && review.patrols.length > 0) return <PatrolPage {...props} />;
  if (page === "mine" && review.mine.length > 0) return <MinePage {...props} />;
  return <CategoryPage {...props} />;
}

function Unreadable(props: ReviewPageProps) {
  return (
    <>
      <div data-yoyo="state">
        <Tally blocks={NO_DECISIONS} />
        <div data-yoyo="state-place">
          <ReviewPlace {...props} />
        </div>
        <ModuleTitle>
          <T>The review can't be read right now.</T>
        </ModuleTitle>
        <StateActions>
          <YoyoButton look="ink" onClick={props.actions.refresh}>
            <T>Try again</T>
          </YoyoButton>
        </StateActions>
      </div>
      <EarlierSessions {...props} />
    </>
  );
}
