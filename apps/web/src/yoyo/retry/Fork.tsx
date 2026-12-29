import type { ReactNode } from "react";

import { type Dot, Dots, type DotTone, glyphDots } from "../ui/dots";
import { useElementWidth } from "../ui/useElementWidth";

const LANE_HEIGHT = 64;
const PITCH = 7;
const WIDE = 100;

export type ForkBranch = "off" | "on" | "running";

const line = (
  [fromX, fromY]: readonly [number, number],
  [toX, toY]: readonly [number, number],
  branch: ForkBranch,
  offset: number,
): Dot[] => {
  const steps = Math.max(1, Math.round(Math.hypot(toX - fromX, toY - fromY) / PITCH));
  const tone: DotTone = branch === "off" ? "faint" : "ink";
  return Array.from({ length: steps + 1 }, (_, step) => ({
    x: fromX + ((toX - fromX) * step) / steps,
    y: fromY + ((toY - fromY) * step) / steps,
    r: 1.5,
    tone,
    ...(branch === "running"
      ? { motion: { kind: "lit" as const, delay: (offset + step) * 0.05 - 2.2 } }
      : {}),
  }));
};

const forkDots = (width: number, branches: ReadonlyArray<ForkBranch>): Dot[] => {
  const middle = (branches.length * LANE_HEIGHT) / 2;
  const [root, bend] = width > WIDE ? [64, 120] : [14, 34];
  // The dots of the quiet branches are under those of the others.
  const drawn = branches
    .map((branch, index) => ({ branch, y: index * LANE_HEIGHT + LANE_HEIGHT / 2 }))
    .toSorted((left, right) => Number(left.branch !== "off") - Number(right.branch !== "off"));
  return [
    ...drawn.flatMap(({ branch, y }) => [
      ...line([root + 14, middle], [bend, middle], branch, 0),
      ...line([bend, middle], [bend, y], branch, 8),
      ...line([bend, y], [width - 2, y], branch, 18),
    ]),
    ...glyphDots({ kind: "ask", x: root, y: middle, pitch: 5, r: 2, tone: "ink" }),
  ];
};

/** One start and a branch to each lane. Every lane is as high as `LANE_HEIGHT`. */
export function Fork(props: {
  readonly branches: ReadonlyArray<ForkBranch>;
  readonly children: ReactNode;
}) {
  const [ref, width] = useElementWidth();
  return (
    <div data-yoyo="fork">
      <div ref={ref}>
        {width > 0 ? (
          <Dots
            width={width}
            height={props.branches.length * LANE_HEIGHT}
            dots={forkDots(width, props.branches)}
          />
        ) : null}
      </div>
      {props.children}
    </div>
  );
}
