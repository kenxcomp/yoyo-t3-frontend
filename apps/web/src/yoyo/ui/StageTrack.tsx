import { Dots, type Dot } from "./dots";
import { useElementWidth } from "./useElementWidth";

export type StageState = "run" | "ask" | "hold" | "done";

const STAGES = 4;

/** The four stages of a task. `at` is the current one, counted from 0. `large` fills its parent. */
export function StageTrack(props: {
  readonly at: number;
  readonly state: StageState;
  readonly large?: boolean;
}) {
  return props.large === true ? <LargeTrack {...props} /> : <Track {...props} {...SMALL} />;
}

const SMALL = { columns: 4, rows: 2, pitch: 4, gap: 6, r: 1.35 };

function LargeTrack(props: { readonly at: number; readonly state: StageState }) {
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

function Track(props: {
  readonly at: number;
  readonly state: StageState;
  readonly large?: boolean;
  readonly columns: number;
  readonly rows: number;
  readonly pitch: number;
  readonly gap: number;
  readonly r: number;
}) {
  const { columns, rows, pitch, gap } = props;
  const dots: Dot[] = [];
  for (let stage = 0; stage < STAGES; stage++) {
    for (let column = 0; column < columns; column++) {
      for (let row = 0; row < rows; row++) {
        dots.push({
          x: 2 + stage * (columns * pitch + gap) + column * pitch,
          y: 2 + row * pitch,
          r: props.r,
          ...stageLook(props, stage, column),
        });
      }
    }
  }
  return <Dots width={STAGES * columns * pitch + 3 * gap} height={rows * pitch} dots={dots} />;
}

function stageLook(
  track: {
    readonly at: number;
    readonly state: StageState;
    readonly large?: boolean;
    readonly columns: number;
  },
  stage: number,
  column: number,
): Pick<Dot, "tone" | "motion"> {
  if (track.state === "done" || stage < track.at) return { tone: track.large ? "ink" : "soft" };
  if (stage > track.at) return { tone: "faint" };
  if (track.state === "ask") return { tone: "signal" };
  if (track.state === "hold") return { tone: column % 2 === 1 ? "faint" : "ink" };
  return {
    tone: "ink",
    motion: { kind: "chase", delay: (-(track.columns - column) * 1.6) / track.columns },
  };
}
