import { Dots, glyphDots, type Dot, type DotGlyphKind } from "./dots";
import { useElementWidth } from "./useElementWidth";

const PITCH = 8;
const TRUNK_Y = 76;
const NODE_Y = 36;
const NARROW = 520;
/** About the widest letter of a label, for a guess that needs no measurement. */
const LETTER = 7;
/** Where the ends of the broken line lie, in steps from the gap and pixels from the line. */
const DEBRIS = [
  [3, -7],
  [4, 6],
  [5, -3],
  [6, 9],
  [7, -6],
  [8, 3],
] as const;

export interface BusNode {
  readonly id: string;
  readonly kind: DotGlyphKind;
  readonly label?: string;
}

/** The line that holds one node for each project. The asking node lights a wire to the question. */
export function BusLine(props: {
  readonly nodes: readonly BusNode[];
  /** The `id` of the node that asks. */
  readonly asking?: string | undefined;
  readonly broken?: boolean | undefined;
  /** What the line says, for assistive technology. Without it the line is decoration. */
  readonly label?: string | undefined;
}) {
  const [ref, width] = useElementWidth();
  const askingAt = props.nodes.findIndex((node) => node.id === props.asking);
  const wire = askingAt >= 0;
  const height = wire ? 116 : 84;
  const space = width / props.nodes.length - LETTER;
  const allFit =
    width >= NARROW && props.nodes.every(({ label = "" }) => label.length * LETTER <= space);
  return (
    <div ref={ref} data-yoyo="bus" data-wire={wire ? "" : undefined}>
      {width > 0 ? (
        <Dots
          width={width}
          height={height}
          dots={busDots(width, height, props.nodes, askingAt, props.broken === true)}
          label={props.label}
        >
          {props.nodes.map((node, index) =>
            node.label === undefined || (!allFit && index !== askingAt) ? null : (
              <text
                key={node.id}
                x={nodeX(width, props.nodes.length, index)}
                y={12}
                textAnchor="middle"
                data-asking={index === askingAt ? "" : undefined}
              >
                {node.label}
              </text>
            ),
          )}
        </Dots>
      ) : null}
    </div>
  );
}

const nodeX = (width: number, count: number, index: number) =>
  Math.round((width * (index + 0.5)) / count / PITCH) * PITCH + 2;

function busDots(
  width: number,
  height: number,
  nodes: readonly BusNode[],
  askingAt: number,
  broken: boolean,
): Dot[] {
  const dots: Dot[] = [];
  const askingX = askingAt >= 0 ? nodeX(width, nodes.length, askingAt) : -1;
  const end = Math.round((width - 10) / PITCH) * PITCH + 2;
  for (let x = 10; x <= end; x += PITCH) {
    if (broken && x > PITCH * 2 && x < PITCH * 9) continue;
    if (x > askingX) dots.push({ x, y: TRUNK_Y, r: 1.3, tone: "faint" });
  }
  if (broken) {
    for (const [step, offset] of DEBRIS) {
      dots.push({
        x: PITCH * step + 2,
        y: TRUNK_Y + offset,
        r: 2.3,
        tone: "broken",
        motion: { kind: "blink", delay: -step * 0.2 },
      });
    }
  }
  for (const [index, node] of nodes.entries()) {
    const x = nodeX(width, nodes.length, index);
    const asking = index === askingAt;
    const kind = broken ? "off" : node.kind;
    for (let y = TRUNK_Y - PITCH; !asking && y > 50; y -= PITCH) {
      dots.push({ x, y, r: 1.3, tone: "faint" });
    }
    const tone = broken ? "faint" : asking ? "signal" : kind === "run" ? "ink" : "soft";
    dots.push(...glyphDots({ kind, x, y: NODE_Y, pitch: 5, r: asking ? 2 : 1.7, tone }));
  }
  if (askingAt >= 0) dots.push(...wireDots(askingX, height));
  return dots;
}

/** Down from the asking node, back along the line and down to the question. */
function wireDots(askingX: number, height: number): Dot[] {
  const path: Array<readonly [number, number]> = [];
  for (let y = TRUNK_Y - PITCH * 3; y < TRUNK_Y; y += PITCH) path.push([askingX, y]);
  for (let x = askingX; x >= 10; x -= PITCH) path.push([x, TRUNK_Y]);
  for (let y = TRUNK_Y + PITCH; y <= height - 2; y += PITCH) path.push([10, y]);
  return path.map(([x, y], index) => ({
    x,
    y,
    r: 1.6,
    tone: "signal",
    motion: { kind: "lit", delay: index * 0.022 - 2.2 },
  }));
}
