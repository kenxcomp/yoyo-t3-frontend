import { Dots, type Dot } from "./dots";
import { useElementWidth } from "./useElementWidth";

/** `still` is a current stage of which nothing more is known. */
export type StageState = "run" | "ask" | "hold" | "done" | "still";
/** What is recorded of one stage. `unknown` is drawn hollow. */
export type StageStep = "done" | "current" | "open" | "unknown";

const STAGES = 4;

interface TrackProps {
  readonly at: number;
  readonly state: StageState;
  readonly large?: boolean;
  /** Draws each stage from its own record. Only the state of the current one comes from `state`. */
  readonly steps?: ReadonlyArray<StageStep> | undefined;
  /** What the track says, for assistive technology. Without it the track is decoration. */
  readonly label?: string | undefined;
}

/** The four stages of a task. `at` is the current one, counted from 0. `large` fills its parent. */
export function StageTrack(props: TrackProps) {
  return props.large === true ? <LargeTrack {...props} /> : <Track {...props} {...SMALL} />;
}

const SMALL = { columns: 4, rows: 2, pitch: 4, gap: 6, r: 1.35 };

function LargeTrack(props: TrackProps) {
  const [ref, width] = useElementWidth();
  const inner = width - 3 * 18;
  const columns = Math.round(inner / 32);
  return (
    <div ref={ref}>
      {columns > 0 ? (
        <Track
          {...props}
          large
          columns={columns}
          rows={3}
          pitch={inner / STAGES / columns}
          gap={18}
          r={1.9}
        />
      ) : null}
    </div>
  );
}

interface Grid {
  readonly columns: number;
  readonly rows: number;
  readonly pitch: number;
  readonly gap: number;
  readonly r: number;
}

function Track(props: TrackProps & Grid) {
  const { columns, rows, pitch, gap } = props;
  const dots: Dot[] = [];
  for (let stage = 0; stage < STAGES; stage++) {
    const step = stepOf(props, stage);
    for (let column = 0; column < columns; column++) {
      for (let row = 0; row < rows; row++) {
        if (step === "unknown" && isInside(props, column, row)) continue;
        dots.push({
          x: 2 + stage * (columns * pitch + gap) + column * pitch,
          y: 2 + row * pitch,
          r: props.r,
          ...stageLook(props, step, column),
        });
      }
    }
  }
  return (
    <Dots
      width={STAGES * columns * pitch + 3 * gap}
      height={rows * pitch}
      dots={dots}
      label={props.label}
    />
  );
}

const stepOf = ({ at, state, steps }: TrackProps, stage: number): StageStep =>
  steps !== undefined
    ? (steps[stage] ?? "unknown")
    : state === "done" || stage < at
      ? "done"
      : stage > at
        ? "open"
        : "current";

/** The dots that a hollow stage leaves out. Two rows have no inside, so only the ends stay. */
const isInside = ({ columns, rows }: Grid, column: number, row: number) =>
  column > 0 && column < columns - 1 && (rows < 3 || (row > 0 && row < rows - 1));

function stageLook(
  track: Pick<TrackProps, "state" | "large"> & Pick<Grid, "columns">,
  step: StageStep,
  column: number,
): Pick<Dot, "tone" | "motion"> {
  if (step === "done") return { tone: track.large === true ? "ink" : "soft" };
  if (step !== "current") return { tone: "faint" };
  if (track.state === "ask") return { tone: "signal" };
  if (track.state === "hold") return { tone: column % 2 === 1 ? "faint" : "ink" };
  if (track.state !== "run") return { tone: "ink" };
  return {
    tone: "ink",
    motion: { kind: "chase", delay: (-(track.columns - column) * 1.6) / track.columns },
  };
}
