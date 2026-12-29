import { type Dot, Dots, glyphDots } from "../ui/dots";

const EDGE = 40;
const CONVERSATION_Y = 42;
const CODE_Y = 90;
const HEIGHT = 116;
const LANE_PITCH = 7;
const LINK_PITCH = 6;

/** Where a round stands. A single one stands at the end, beside the present. */
export const roundX = (width: number, count: number, index: number): number =>
  EDGE + (width - 2 * EDGE) * (count > 1 ? index / (count - 1) : 1);

export interface LaneSelection {
  /** The index of the selected round. */
  readonly at: number;
  /** The code comes back too. */
  readonly restores: boolean;
}

const mark = (kind: "ask" | "idle", x: number, y: number, tone: Dot["tone"]) =>
  glyphDots({ kind, x, y, pitch: 3.4, r: 1.3, tone });

/** The rounds of the conversation, and under them the code that was saved. */
export function Lanes(props: {
  readonly width: number;
  /** For each round whether its code is saved. */
  readonly rounds: ReadonlyArray<boolean>;
  readonly selection: LaneSelection | null;
  /** What it says for a page that has no text yet. */
  readonly label?: string | undefined;
}) {
  const { width, rounds, selection } = props;
  const xAt = (index: number) => roundX(width, rounds.length, index);
  const at = selection?.at ?? -1;
  const reached = selection === null ? -1 : xAt(at) + 1;
  const dots: Dot[] = [];
  for (let x = EDGE; x <= width - EDGE; x += LANE_PITCH) {
    const isPast = x <= reached;
    const isCodePast = isPast && selection?.restores === true;
    dots.push({ x, y: CONVERSATION_Y, r: 1.3, tone: isPast ? "soft" : "faint" });
    dots.push({ x, y: CODE_Y, r: 1.3, tone: isCodePast ? "soft" : "faint" });
  }
  for (const [index, isSaved] of rounds.entries()) {
    if (index === at) continue;
    const tone = index < at ? "ink" : "soft";
    dots.push(...mark("ask", xAt(index), CONVERSATION_Y, tone));
    if (isSaved) dots.push(...mark("idle", xAt(index), CODE_Y, tone));
  }
  return <Dots width={width} height={HEIGHT} dots={dots} label={props.label} />;
}

/** The selected round, and the link to the code that a retry starts from. */
export function LaneLink(props: {
  readonly width: number;
  readonly count: number;
  readonly selection: LaneSelection;
  readonly now: string;
}) {
  const { width, count, selection } = props;
  const from = roundX(width, count, selection.at);
  const to = selection.restores ? from : width - EDGE;
  const [top, bottom] = [CONVERSATION_Y + 10, CODE_Y - 8];
  const steps = Math.max(1, Math.floor(Math.hypot(to - from, bottom - top) / LINK_PITCH));
  const dots: Dot[] = [
    ...mark("ask", from, CONVERSATION_Y, "signal"),
    ...mark("idle", to, CODE_Y, "signal"),
  ];
  for (let step = 0; step < steps; step++) {
    const x = from + ((to - from) * step) / steps;
    dots.push({ x, y: top + ((bottom - top) * step) / steps, r: 1.5, tone: "signal" });
  }
  return (
    <Dots width={width} height={HEIGHT} dots={dots}>
      {selection.restores ? null : (
        <text x={to - 24} y={CODE_Y + 20} textAnchor="end">
          {props.now}
        </text>
      )}
    </Dots>
  );
}
