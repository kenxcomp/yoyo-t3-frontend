import { Plural, T, Var } from "gt-react";

import { DotGlyph } from "../ui/DotGlyph";
import { ListRow } from "../ui/ListRow";
import { ModuleTitle } from "../ui/ModuleFrame";
import { useTimes } from "../ui/useTimes";
import type { ReviewPageProps } from "./ReviewModule";
import { BackToReview, ReviewPlace } from "./ReviewPlace";
import { PatrolState } from "./ReviewRows";

/** What the patrols of the shown session have recorded. */
export function PatrolPage(props: ReviewPageProps) {
  const times = useTimes();
  const { review } = props;
  return (
    <>
      <div data-yoyo="frame-top enter">
        <BackToReview {...props} />
        <ReviewPlace {...props} isBelow />
        <ModuleTitle>
          {review.isCalm && review.arePatrolsLastNight ? (
            <T>All was well last night</T>
          ) : (
            <PatrolState review={review} />
          )}
        </ModuleTitle>
        {review.patrolState === "unknown" ? null : (
          <p data-yoyo="lead">
            {review.patrolState === "hourly" ? <T>Checked every hour.</T> : <T>It has stopped.</T>}
          </p>
        )}
      </div>
      <div data-yoyo="page-list">
        {review.patrols.map(({ at, summary, threadsChecked }, index) => (
          <ListRow
            // oxlint-disable-next-line react/no-array-index-key -- two patrols can have the same time
            key={index}
            mark={<DotGlyph kind="done" tone="soft" />}
            text={
              summary || (
                <T>
                  <Plural n={threadsChecked} one={<>1 conversation checked</>}>
                    <Var>{threadsChecked}</Var> conversations checked
                  </Plural>
                </T>
              )
            }
            state={times.recent(at, props.now)}
          />
        ))}
      </div>
    </>
  );
}
