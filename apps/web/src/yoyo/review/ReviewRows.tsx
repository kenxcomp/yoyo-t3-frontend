import type { AuditCategory } from "@t3tools/yoyo-link/audit";
import { Plural, T, useGT, useMessages, Var } from "gt-react";
import type { ReactNode } from "react";

import { reviewPart } from "../target/target";
import { DotGlyph } from "../ui/DotGlyph";
import { ListRow } from "../ui/ListRow";
import { showTitle } from "../ui/ModuleFrame";
import { Section } from "../ui/Section";
import { useTimes } from "../ui/useTimes";
import { categoryName } from "./reviewCopy";
import type { ReviewPageProps } from "./ReviewModule";

/** The other categories, and the ways to what is not a decision. */
export function ReviewRows(props: ReviewPageProps & { readonly open: (category: string) => void }) {
  const m = useMessages();
  const { review } = props;
  const openCategory = (category: string) => {
    props.open(category);
    showTitle();
  };
  const rowOf = (row: AuditCategory, state: ReactNode, isSeen: boolean) => (
    <ListRow
      key={row.category}
      mark={isSeen ? <DotGlyph kind="done" tone="soft" /> : <DotGlyph kind="idle" />}
      text={m(categoryName(row))}
      state={state}
      quiet
      onClick={() => openCategory(row.category)}
    />
  );
  const others = moreRows(props);
  if (review.left.length + review.seen.length + others.length === 0) return null;
  return (
    <Section>
      {review.left.map((row) =>
        rowOf(
          row,
          <T>
            <Plural n={row.decisions.length} one={<>1 decision</>}>
              <Var>{row.decisions.length}</Var> decisions
            </Plural>
          </T>,
          false,
        ),
      )}
      {review.seen.map((row) =>
        rowOf(row, <T context="a category that was looked through">Seen</T>, true),
      )}
      {others.length === 0 || review.page === "empty" ? null : <div data-yoyo="rule" />}
      {others}
    </Section>
  );
}

function moreRows(props: ReviewPageProps): ReadonlyArray<ReactNode> {
  const { review, shown, place, actions } = props;
  const thread = shown.conversation?.threadId ?? null;
  const { sessionId } = reviewPart(place.part);
  const go = (page: string) => () =>
    actions.go("review", { thread, part: sessionId === null ? page : `${page}:${sessionId}` });
  const mine = review.mine.length;
  const rules = new Set(review.rules.map(({ rule }) => rule.category)).size;
  const patrols = review.patrols.length;
  const isDamaged = review.rulesState === "damaged";
  const rows: ReactNode[] = [];
  if (mine > 0) {
    rows.push(
      <ListRow
        key="mine"
        mark={<DotGlyph kind="hold" />}
        text={<T>Only you can handle</T>}
        state={
          <T>
            <Plural n={mine} one={<>1 item</>}>
              <Var>{mine}</Var> items
            </Plural>
          </T>
        }
        quiet
        onClick={go("mine")}
      />,
    );
  }
  if (review.rulesState !== "off" && (review.page !== "empty" || rules > 0 || isDamaged)) {
    rows.push(
      <ListRow
        key="rules"
        mark={<DotGlyph kind="done" tone="soft" />}
        text={<T>No longer asked</T>}
        state={
          isDamaged ? (
            <T>Can't be read</T>
          ) : (
            <T>
              <Plural n={rules} one={<>1 category</>}>
                <Var>{rules}</Var> categories
              </Plural>
            </T>
          )
        }
        quiet
        onClick={go("rules")}
      />,
    );
  }
  if (patrols > 0) {
    rows.push(
      <ListRow
        key="patrol"
        mark={<DotGlyph kind="done" tone="soft" />}
        text={<T>Night patrol</T>}
        state={<PatrolState review={review} />}
        quiet
        onClick={go("patrol")}
      />,
    );
  }
  return rows;
}

/** What the patrols have found, as a title or at the end of a row. */
export function PatrolState({ review }: Pick<ReviewPageProps, "review">) {
  const count = review.patrols.length;
  return review.isCalm ? (
    <T>All is well</T>
  ) : (
    <T>
      <Plural n={count} one={<>Checked once</>}>
        Checked <Var>{count}</Var> times
      </Plural>
    </T>
  );
}

/** Every other session that still can be opened. */
export function EarlierSessions({ review, shown, actions }: ReviewPageProps) {
  const gt = useGT();
  const times = useTimes();
  if (review.earlier.length === 0) return null;
  const thread = shown.conversation?.threadId ?? null;
  return (
    <Section caption={gt`Earlier sessions`}>
      {review.earlier.map((session) => (
        <ListRow
          key={session.session}
          mark={<DotGlyph kind="idle" />}
          text={times.full(session.enabledAt) || session.targetBranch || session.sessionId}
          note={session.scoped ? session.scopeLabel : null}
          quiet
          onClick={() => actions.go("review", { thread, part: `session:${session.sessionId}` })}
        />
      ))}
    </Section>
  );
}
