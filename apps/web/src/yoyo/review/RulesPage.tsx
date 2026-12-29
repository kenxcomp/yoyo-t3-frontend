import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { Chevron } from "../ui/Chevron";
import { ModuleTitle } from "../ui/ModuleFrame";
import { useTimes } from "../ui/useTimes";
import { YoyoButton } from "../ui/YoyoButton";
import { categoryName } from "./reviewCopy";
import type { ReviewPageProps } from "./ReviewModule";
import { BackToReview, ReviewPlace } from "./ReviewPlace";
import type { RuleRow } from "./reviewView";
import { rangeName, RuleRange } from "./RuleRange";

interface RulesPageProps extends ReviewPageProps {
  readonly loadMore: () => Promise<void>;
}

/** The standing rules, with what each one has decided. */
export function RulesPage(props: RulesPageProps) {
  const { review } = props;
  const isDamaged = review.rulesState === "damaged";
  const hasRules = review.rules.length > 0;
  return (
    <>
      <div data-yoyo="frame-top enter">
        <BackToReview {...props} />
        <ReviewPlace {...props} isBelow />
        <ModuleTitle>
          {isDamaged ? (
            <T>The rules can't be read right now.</T>
          ) : hasRules ? (
            <T>You are no longer asked about these</T>
          ) : (
            <T>You are asked about everything first</T>
          )}
        </ModuleTitle>
        {isDamaged ? null : (
          <p data-yoyo="lead">
            {hasRules ? (
              <T>
                The recommended way is used and recorded. Merging, deleting and releasing always ask
                you first.
              </T>
            ) : (
              <T>Turn on “Don't ask again” in the review, and it appears here.</T>
            )}
          </p>
        )}
      </div>
      {isDamaged ? (
        <div data-yoyo="actions page-list">
          <YoyoButton look="ink" onClick={props.actions.refresh}>
            <T>Try again</T>
          </YoyoButton>
        </div>
      ) : (
        <div data-yoyo="page-list">
          {review.rules.map((row) => (
            <Rule key={`${row.rule.scope}:${row.rule.ruleId}`} {...props} row={row} />
          ))}
        </div>
      )}
    </>
  );
}

function Rule(props: RulesPageProps & { readonly row: RuleRow }) {
  const m = useMessages();
  const { rule } = props.row;
  const { reviewWrites: writes } = props;
  const { scope } = rule;
  const range = rangeName(scope);
  return (
    <details>
      <summary data-yoyo="row state-row">
        <span data-yoyo="row-text">
          {m(categoryName(rule))}
          {rule.hidden ? (
            <small>
              <T>Covered by the rule of this project</T>
            </small>
          ) : null}
        </span>
        <span data-yoyo="row-state">{range === null ? null : m(range)}</span>
        <Chevron />
      </summary>
      <div data-yoyo="row-body flush">
        <Uses {...props} />
        {scope === "unknown" ? null : (
          <div data-yoyo="actions">
            <RuleRange
              scope={scope}
              isDisabled={!writes.canChangeRules}
              onMove={(to) => writes.moveRule(rule.category, scope, to)}
            />
            <YoyoButton
              look="ghost"
              disabled={!writes.canChangeRules}
              onClick={() => writes.revokeRule(rule.category, scope)}
            >
              <T context="ends a standing rule">Ask again</T>
            </YoyoButton>
          </div>
        )}
      </div>
    </details>
  );
}

function Uses({ row, review, now, loadMore }: RulesPageProps & { readonly row: RuleRow }) {
  const gt = useGT();
  const times = useTimes();
  const [isLoading, setLoading] = useState(false);
  const { uses, count } = row;
  const more = async () => {
    setLoading(true);
    await loadMore();
    setLoading(false);
  };
  return (
    <>
      <p>
        {uses.length === 0 && (count === 0 || review.moreUsesFrom === null) ? (
          <T>Not used yet.</T>
        ) : count === null ? (
          <T>Used lately:</T>
        ) : count === 1 ? (
          <T>Used once:</T>
        ) : (
          <T>
            Used <Var>{count}</Var> times. The latest:
          </T>
        )}
      </p>
      {uses.map((use, index) => (
        <p key={use.auditId || index} data-yoyo="use">
          <span>{times.recent(use.at, now)}</span>
          <span>{use.summary || use.recommendedChoice}</span>
        </p>
      ))}
      {review.moreUsesFrom === null ? null : (
        <YoyoButton look="text" disabled={isLoading} onClick={() => void more()}>
          {gt({ context: "shows the rest of a list" })`More`}
        </YoyoButton>
      )}
    </>
  );
}
