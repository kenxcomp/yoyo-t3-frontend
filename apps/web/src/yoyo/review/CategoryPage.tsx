import type { AuditCategory, RuleScope } from "@t3tools/yoyo-link/audit";
import { Plural, T, useGT, useMessages, Var } from "gt-react";

import { Details } from "../ui/Details";
import { GlassSlab } from "../ui/GlassSlab";
import { ModuleTitle, showTitle, StatusText } from "../ui/ModuleFrame";
import { Switch } from "../ui/Switch";
import { YoyoButton } from "../ui/YoyoButton";
import { DecisionRow } from "./DecisionRow";
import { categoryName } from "./reviewCopy";
import type { ReviewPageProps } from "./ReviewModule";
import { BackToReview, ReviewPlace } from "./ReviewPlace";
import { EarlierSessions, ReviewRows } from "./ReviewRows";
import { ruleOffer } from "./reviewView";
import { RuleRange } from "./RuleRange";
import { NO_DECISIONS, Tally } from "./Tally";

interface CategoryPageProps extends ReviewPageProps {
  /** Null shows the next one that is open. */
  readonly open: (category: string | null) => void;
}

/** The start of the review: one category after the other, all seen, or nothing to look at. */
export function CategoryPage(props: CategoryPageProps) {
  const { review, place } = props;
  const isActive = review.session?.status === "active";
  const isEmpty = review.page === "empty";
  const top = isEmpty ? "state enter" : "enter";
  return (
    <>
      <div data-yoyo={`frame-top ${top}`}>
        {place.part !== null && review.session !== null ? <BackToReview {...props} /> : null}
        {isEmpty ? <Tally blocks={NO_DECISIONS} /> : null}
        <div data-yoyo={isEmpty ? "state-place" : "start-place"}>
          <ReviewPlace {...props} />
        </div>
        <Title {...props} />
      </div>
      {isActive ? (
        <StatusText>
          <p>
            <T>Autonomous mode is still on, so new decisions can appear.</T>
          </p>
        </StatusText>
      ) : null}
      {isEmpty ? null : <SeenTally {...props} />}
      {review.shown === null ? null : (
        <Category key={review.shown.category} {...props} category={review.shown} />
      )}
      <ReviewRows {...props} />
      <EarlierSessions {...props} />
    </>
  );
}

function Title({ review }: CategoryPageProps) {
  const { count, page } = review;
  if (page === "empty") {
    return (
      <>
        <ModuleTitle>
          <T>No decisions to look through</T>
        </ModuleTitle>
        <p data-yoyo="lead">
          <T>Every decision that autonomous mode makes for you stays here.</T>
        </p>
      </>
    );
  }
  if (page === "seen") {
    return (
      <>
        <ModuleTitle>
          <T>All seen</T>
        </ModuleTitle>
        <p data-yoyo="lead">
          <T>Send a correction prompt to the conversation for anything you want changed.</T>
        </p>
      </>
    );
  }
  return (
    <>
      <ModuleTitle>
        {review.isLastNight ? (
          <T>
            <Plural n={count} one={<>Last night 1 decision was made for you</>}>
              Last night <Var>{count}</Var> decisions were made for you
            </Plural>
          </T>
        ) : (
          <T>
            <Plural n={count} one={<>1 decision was made for you</>}>
              <Var>{count}</Var> decisions were made for you
            </Plural>
          </T>
        )}
      </ModuleTitle>
      <p data-yoyo="lead">
        <T>Go through them by category and change what you don't agree with.</T>
      </p>
    </>
  );
}

function SeenTally({ review }: CategoryPageProps) {
  const gt = useGT();
  const seen = review.tally.reduce((sum, row) => sum + (row.isSeen ? row.count : 0), 0);
  return (
    <Tally
      label={gt`${{ seen }} of ${{ count: review.count }} decisions seen`}
      blocks={review.tally.map(({ category, count, isSeen }) => ({
        count,
        tone: isSeen ? "ink" : category === review.shown?.category ? "signal" : "faint",
      }))}
    />
  );
}

function Category(props: CategoryPageProps & { readonly category: AuditCategory }) {
  const gt = useGT();
  const m = useMessages();
  const { category, review, reviewWrites: writes, now, open } = props;
  const count = category.decisions.length;
  const offer = ruleOffer(review, category);
  return (
    <section>
      <h2 data-yoyo="category">
        {m(categoryName(category))}
        <span>
          <T>
            <Plural n={count} one={<>1 decision</>}>
              <Var>{count}</Var> decisions
            </Plural>
          </T>
        </span>
      </h2>
      {category.decisions.map((decision) => (
        <DecisionRow
          key={decision.id}
          decision={decision}
          now={now}
          openConversation={props.actions.openConversation}
        />
      ))}
      <GlassSlab aura>
        <div data-yoyo="slab-line">
          {offer === "offered" ? (
            <Rule category={category} writes={writes} />
          ) : (
            <span data-yoyo="slab-note">
              {offer === "rules_damaged" ? (
                <T>The rules can't be read right now.</T>
              ) : (
                <T>You are always asked first about this category</T>
              )}
            </span>
          )}
          {category.confirmed ? null : (
            <YoyoButton
              look="primary"
              disabled={!writes.canConfirm || review.areReceiptsDamaged}
              onClick={() =>
                writes.confirm(category, () => {
                  open(null);
                  showTitle();
                })
              }
            >
              <T context="marks a category of decisions as looked through">Seen</T>
            </YoyoButton>
          )}
        </div>
      </GlassSlab>
      {review.areReceiptsDamaged ? (
        <p data-yoyo="slab-below">
          <T>What was seen before can't be read.</T>
        </p>
      ) : null}
      {offer === "always_asked" && category.ineligibleReason !== "" ? (
        <Details summary={gt({ context: "opens the reason" })`Why`}>
          <p data-yoyo="written">{category.ineligibleReason}</p>
        </Details>
      ) : null}
    </section>
  );
}

function Rule(props: {
  readonly category: AuditCategory;
  readonly writes: ReviewPageProps["reviewWrites"];
}) {
  const { category, writes } = props;
  const { rule } = category;
  const scope: RuleScope | null = rule === null || rule.scope === "unknown" ? null : rule.scope;
  return (
    <>
      <Switch
        checked={rule !== null}
        disabled={!writes.canChangeRules || (rule !== null && scope === null)}
        onChange={() => {
          if (rule === null) writes.createRule(category);
          else if (scope !== null) writes.revokeRule(category.category, scope);
        }}
      >
        <T context="standing rule: decides without asking">Don't ask again</T>
      </Switch>
      {scope === null ? null : (
        <RuleRange
          scope={scope}
          isDisabled={!writes.canChangeRules}
          onMove={(to) => writes.moveRule(category.category, scope, to)}
        />
      )}
    </>
  );
}
