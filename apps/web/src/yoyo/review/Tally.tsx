import { Dots, type Dot } from "../ui/dots";
import { useElementWidth } from "../ui/useElementWidth";

const PITCH = 8;
const GAP = 20;

interface Block {
  readonly count: number;
  readonly tone: "ink" | "signal" | "faint";
}

/** One block for each category, as wide as its share of the decisions. */
export function Tally(props: {
  readonly blocks: ReadonlyArray<Block>;
  readonly label?: string | undefined;
}) {
  const [ref, width] = useElementWidth();
  return (
    <div ref={ref} data-yoyo="tally">
      {width > 0 ? (
        <Dots width={width} height={16} dots={tallyDots(width, props.blocks)} label={props.label} />
      ) : null}
    </div>
  );
}

function tallyDots(width: number, blocks: ReadonlyArray<Block>): Dot[] {
  const total = blocks.reduce((sum, { count }) => sum + count, 0);
  const gap = Math.min(GAP, width / (2 * blocks.length));
  const share = (width - gap * (blocks.length - 1)) / Math.max(total, 1);
  const dots: Dot[] = [];
  let x = 2;
  for (const { count, tone } of blocks) {
    const columns = Math.max(1, Math.floor((count * share) / PITCH));
    for (let column = 0; column < columns; column++) {
      for (const y of [3, 3 + PITCH]) dots.push({ x: x + column * PITCH, y, r: 1.7, tone });
    }
    x += count * share + gap;
  }
  return dots;
}

/** The shape of a night, for a page without decisions. */
export const NO_DECISIONS: ReadonlyArray<Block> = [3, 4, 2, 2].map((count) => ({
  count,
  tone: "faint",
}));
