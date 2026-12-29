import { Plural, T, useGT, Var } from "gt-react";

import { DotGlyph } from "../ui/DotGlyph";
import { ListRow } from "../ui/ListRow";
import { showTitle } from "../ui/ModuleFrame";
import { Section } from "../ui/Section";
import { useTimes } from "../ui/useTimes";
import type { RetryStart } from "./planRetry";
import type { SavedMoment } from "./retryView";

export function SavedMoments(props: {
  readonly moments: ReadonlyArray<SavedMoment>;
  readonly onChoose: (start: RetryStart, runId: string | null) => void;
}) {
  const gt = useGT();
  const times = useTimes();
  if (props.moments.length === 0) return null;
  return (
    <Section caption={<T>Saved moments</T>}>
      {props.moments.map(({ snapshot, round }) => {
        const { snapshotId, label, createdAt, dirtyCount } = snapshot;
        return (
          <ListRow
            key={snapshotId}
            quiet
            mark={<DotGlyph kind="ask" tone="soft" />}
            text={label}
            note={
              <>
                {times.full(createdAt)}
                {dirtyCount > 0 ? (
                  <span data-yoyo="note-part">
                    <T>
                      <Plural n={dirtyCount} one={<>1 file not committed</>}>
                        <Var>{dirtyCount}</Var> files not committed
                      </Plural>
                    </T>
                  </span>
                ) : null}
              </>
            }
            state={round === null ? null : gt`Round ${{ n: round.ordinal }}`}
            onClick={() => {
              props.onChoose({ snapshotId }, round?.runId ?? null);
              showTitle();
            }}
          />
        );
      })}
    </Section>
  );
}
