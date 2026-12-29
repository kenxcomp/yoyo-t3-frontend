import type { BridgeRetry } from "@t3tools/yoyo-link/retry";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { StateActions } from "../states/StatePage";
import type { LocalThread, ShownPlace } from "../target/target";
import { shownRead, placeKey } from "../target/shownRead";
import type { TargetModuleProps } from "../target/targetContext";
import { FocusAfterLoading, NoProject, TargetNotices } from "../target/TargetNotices";
import { TargetChooser } from "../target/TargetChooser";
import { NO_MODELS, NO_ROUNDS, WriteStatus } from "../target/WriteStatus";
import { ModuleFrame, ModuleTitle } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { AdoptionPage } from "./AdoptionPage";
import { EndedPage } from "./EndedPage";
import { MomentPage } from "./MomentPage";
import { OpenPlanStatus } from "./OpenPlanStatus";
import { PickPage } from "./PickPage";
import { PreparedPage } from "./PreparedPage";
import { QuietLanes } from "./QuietLanes";
import { ResultsPage } from "./ResultsPage";
import { useRetryForm } from "./retryMemory";
import { isHidden, retryView, type RetryView } from "./retryView";
import { RunningPage } from "./RunningPage";
import { SessionLists } from "./SessionLists";
import { type RetryWrites, useRetryWrites } from "./useRetryWrites";

import "./retry.css";

/** What every page of a retry gets. */
export interface RetryPageProps extends TargetModuleProps {
  readonly shown: ShownPlace;
  readonly conversation: LocalThread;
  readonly data: BridgeRetry;
  readonly retry: RetryView;
  readonly retryWrites: RetryWrites;
}

export interface SessionPageProps extends RetryPageProps {
  readonly session: NonNullable<RetryView["session"]>;
}

export function RetryModule(props: TargetModuleProps) {
  const { shown, place } = props;
  const key = placeKey(place, shown);
  return (
    <ModuleFrame place={key}>
      {shown === null ? <NoProject /> : <RetryContent key={key} {...props} shown={shown} />}
    </ModuleFrame>
  );
}

function RetryContent(props: TargetModuleProps & Pick<RetryPageProps, "shown">) {
  const gt = useGT();
  const { shown, place, view, targetActions, localRounds } = props;
  const read = shownRead("retry", view, shown, place);
  const writes = useRetryWrites(props, read);
  const [kept, setKept] = useState<string | null>(null);
  const [isPicking, setPicking] = useState(false);
  const { conversation } = shown;
  const [{ start }] = useRetryForm(conversation?.threadId ?? "");
  const chooser = (
    <TargetChooser projects={props.projects} shown={shown} choose={targetActions.choose} />
  );
  const notices = (
    <TargetNotices
      shown={shown}
      dispatcher={writes.writing.dispatcher}
      needsConversation
      choose={targetActions.choose}
    />
  );

  if (conversation === null) {
    return (
      <>
        <EmptyPage chooser={chooser} />
        {notices}
      </>
    );
  }
  // A retry that ends here goes on to its result, although it is not an open one any more.
  const part = place.part ?? (kept === null ? null : `session:${kept}`);
  const retry =
    read === null ? null : retryView({ retry: read, facts: props.facts, local: localRounds, part });
  // The page for the models takes its first round only once. The rounds of an earlier publication
  // can be old, so that round waits for the first one of this page.
  const needsStart = retry?.page === "pick" && start === null && !isPicking;
  const rounds = needsStart && props.facts === "pending" ? "waiting" : retry?.roundsState;
  const isWithout = needsStart || retry?.page === "empty";
  const isUnread = isWithout && rounds === "unread";
  const isWaiting = isWithout && rounds === "waiting";
  // The way out of an open plan must not depend on what else can be shown.
  const openPlan = (
    <OpenPlanStatus
      conversation={conversation}
      retryWrites={writes}
      unansweredPlans={props.unansweredPlans}
      targetActions={targetActions}
    />
  );
  const hasModels = props.facts === "published" || props.facts === "catalog_only";
  const session = retry?.session ?? null;
  const status = (
    <WriteStatus
      writing={writes.writing}
      facts={place.part === "pick" && !hasModels ? NO_MODELS : NO_ROUNDS}
      hidesReason={read?.data == null || (session !== null && isHidden(session))}
    />
  );
  if (read === null || retry === null || isWaiting) {
    return (
      <>
        <div data-yoyo="state">
          <QuietLanes label={gt`Connecting`} />
          <div data-yoyo="state-place">{chooser}</div>
          <FocusAfterLoading />
        </div>
        {openPlan}
        {status}
      </>
    );
  }
  const shownId = place.part === null ? (retry.session?.sessionId ?? null) : null;
  if (shownId !== null && shownId !== kept) setKept(shownId);
  const { data } = read;
  const showsModels = retry.page === "pick" && !isUnread;
  if (showsModels !== isPicking) setPicking(showsModels);
  if (data === null || isUnread || retry.page === "damaged" || retry.page === "unreadable") {
    return (
      <>
        <div data-yoyo="state">
          <QuietLanes />
          <div data-yoyo="state-place">{chooser}</div>
          <ModuleTitle>
            {isUnread ? (
              <T>The rounds of this conversation can't be read right now.</T>
            ) : (
              <T>The records of the retries can't be read.</T>
            )}
          </ModuleTitle>
          {retry.page === "damaged" ? (
            <p data-yoyo="lead">
              <T>Nothing was changed.</T>
            </p>
          ) : null}
          <StateActions>
            <YoyoButton look="ink" onClick={props.actions.refresh}>
              <T>Try again</T>
            </YoyoButton>
          </StateActions>
        </div>
        {openPlan}
        {notices}
        {status}
      </>
    );
  }
  const page = { ...props, conversation, data, retry, retryWrites: writes };
  return (
    <>
      {retry.page === "empty" ? (
        <>
          <EmptyPage chooser={chooser} />
          {openPlan}
          <SessionLists {...page} />
        </>
      ) : (
        <RetryPage {...page} />
      )}
      {notices}
      {status}
    </>
  );
}

function RetryPage(props: RetryPageProps) {
  const { session, page } = props.retry;
  if (session === null) {
    return page === "pick" ? <PickPage {...props} /> : <MomentPage {...props} />;
  }
  const own = { ...props, session };
  // A retry goes from one page to the next by itself, so nothing of one is kept for the next.
  switch (page) {
    case "prepared":
      return <PreparedPage key={session.sessionId} {...own} />;
    case "running":
      return <RunningPage key={session.sessionId} {...own} />;
    case "results":
      return <ResultsPage key={session.sessionId} {...own} />;
    case "adoption":
      return <AdoptionPage key={session.sessionId} {...own} />;
    default:
      return <EndedPage key={session.sessionId} {...own} />;
  }
}

function EmptyPage(props: { readonly chooser: ReactNode }) {
  return (
    <div data-yoyo="state enter retry-empty">
      <QuietLanes />
      <div data-yoyo="state-place">{props.chooser}</div>
      <ModuleTitle>
        <T>Start over from here when a result isn't right</T>
      </ModuleTitle>
      <p data-yoyo="lead">
        <T>
          Talk for a few rounds first. Then you can go back to any of them and let several models
          try again.
        </T>
      </p>
    </div>
  );
}
