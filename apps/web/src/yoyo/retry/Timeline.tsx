import { T, useGT } from "gt-react";

import { StateActions } from "../states/StatePage";
import { RadioGroup } from "../ui/RadioGroup";
import { useElementWidth } from "../ui/useElementWidth";
import { YoyoButton } from "../ui/YoyoButton";
import { LaneLink, Lanes, roundX } from "./Lanes";
import type { RetryStart } from "./planRetry";
import { type Moment, type RetryView, type Round, roundWindow } from "./retryView";

/** The code of a round comes back only from a saved moment, so that is what a click selects. */
const startOf = ({ runId, saved: [newest] }: Round): RetryStart =>
  newest === undefined ? { runId } : { snapshotId: newest.snapshotId };

/** The rounds as a slider. */
export function Timeline(props: {
  readonly retry: RetryView;
  readonly moment: Moment | null;
  readonly last: string | null;
  readonly onLook: (last: string | null) => void;
  readonly onChoose: (start: RetryStart, runId: string) => void;
}) {
  const gt = useGT();
  const [ref, width] = useElementWidth();
  const { retry, moment, onLook } = props;
  const { shown, earlier, later } = roundWindow(retry.rounds, props.last);
  const at = shown.findIndex(({ runId }) => runId === moment?.round?.runId);
  const selected = shown[at];
  const selection = selected === undefined ? null : { at, restores: moment?.code === "restores" };
  const nameOf = ({ ordinal, title }: Round) =>
    title === null
      ? gt`Round ${{ n: ordinal }}`
      : gt({
          context: "the number of a round and its request",
        })`Round ${{ n: ordinal }}, ${{ title }}`;
  return (
    <>
      <div ref={ref} data-yoyo="timeline">
        {width === 0 ? null : (
          <RadioGroup
            label={gt`Rounds`}
            look="timeline-rounds"
            options={shown.map((round, index) => ({
              value: round.runId,
              content: null,
              name: nameOf(round),
              style: { left: roundX(width, shown.length, index) },
            }))}
            chosen={selected?.runId ?? null}
            onChoose={(runId) => {
              const round = shown.find((row) => row.runId === runId);
              if (round !== undefined) props.onChoose(startOf(round), runId);
            }}
          >
            <Lanes
              width={width}
              rounds={shown.map(({ saved }) => saved.length > 0)}
              selection={selection}
            />
            {selection === null ? null : (
              <>
                <div
                  data-yoyo="timeline-hand glass"
                  style={{ left: roundX(width, shown.length, at) }}
                />
                <LaneLink
                  width={width}
                  count={shown.length}
                  selection={selection}
                  now={gt({ context: "the code as it is now" })`Now`}
                />
              </>
            )}
          </RadioGroup>
        )}
        {width === 0 || selected === undefined ? null : (
          <p
            data-yoyo="timeline-label"
            style={{
              left: roundX(width, shown.length, at),
              translate: `clamp(${-roundX(width, shown.length, at)}px, -50%, calc(${width - roundX(width, shown.length, at)}px - 100%))`,
            }}
          >
            <b>{gt`Round ${{ n: selected.ordinal }}`}</b>
            {selected.title === null ? null : <span>{selected.title}</span>}
          </p>
        )}
      </div>
      {earlier === null && later === null ? null : (
        <div data-yoyo="timeline-more">
          <StateActions>
            <YoyoButton look="text" disabled={earlier === null} onClick={() => onLook(earlier)}>
              <T>Earlier rounds</T>
            </YoyoButton>
            <YoyoButton look="text" disabled={later === null} onClick={() => onLook(later)}>
              <T>Later rounds</T>
            </YoyoButton>
          </StateActions>
        </div>
      )}
    </>
  );
}
