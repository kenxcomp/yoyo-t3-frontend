import type { CSSProperties, ReactNode } from "react";

/** `current` takes the text color, for a glyph outside of the Yoyo page. */
export type DotTone = "faint" | "soft" | "ink" | "signal" | "broken" | "current";

export interface Dot {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly tone: DotTone;
  readonly motion?: { readonly kind: "lit" | "chase" | "blink"; readonly delay: number };
}

const MATRICES = {
  idle: [".###.", "#...#", "#...#", "#...#", ".###."],
  run: [".###.", "#...#", "#...#", "#...#", ".###."],
  ask: ["..#..", ".###.", "#####", ".###.", "..#.."],
  done: [".....", "....#", "...#.", "#.#..", ".#..."],
  off: ["..#..", ".....", "#...#", ".....", "..#.."],
  hold: [".....", ".#.#.", ".#.#.", ".#.#.", "....."],
  hub: ["..#..", ".#.#.", "#.#.#", ".#.#.", "..#.."],
} as const;

export type DotGlyphKind = keyof typeof MATRICES;

export function glyphDots(input: {
  readonly kind: DotGlyphKind;
  readonly x: number;
  readonly y: number;
  readonly pitch: number;
  readonly r: number;
  readonly tone: DotTone;
}): Dot[] {
  const dots: Dot[] = [];
  for (const [row, line] of MATRICES[input.kind].entries()) {
    for (const [column, cell] of [...line].entries()) {
      if (cell !== "#") continue;
      const turn = (Math.atan2(row - 2, column - 2) / Math.PI + 1) / 2;
      dots.push({
        x: input.x + (column - 2) * input.pitch,
        y: input.y + (row - 2) * input.pitch,
        r: input.r,
        tone: input.tone,
        ...(input.kind === "run"
          ? { motion: { kind: "chase" as const, delay: turn * 1.6 - 1.6 } }
          : {}),
      });
    }
  }
  return dots;
}

/** Decoration for assistive technology, unless it has a label. */
export function Dots(props: {
  readonly width: number;
  readonly height: number;
  readonly dots: readonly Dot[];
  readonly className?: string | undefined;
  readonly label?: string | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <svg
      width={props.width}
      height={props.height}
      viewBox={`0 0 ${props.width} ${props.height}`}
      data-yoyo="dots"
      className={props.className}
      {...(props.label === undefined
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": props.label })}
    >
      {props.dots.map((dot, index) => (
        <circle
          // oxlint-disable-next-line react/no-array-index-key -- a dot has no identity but its place in the drawing
          key={index}
          cx={dot.x}
          cy={dot.y}
          r={dot.r}
          data-tone={dot.tone}
          {...(dot.tone === "current" ? { fill: "currentColor" } : {})}
          {...(dot.motion
            ? {
                "data-motion": dot.motion.kind,
                style: { "--yoyo-delay": `${dot.motion.delay.toFixed(2)}s` } as CSSProperties,
              }
            : {})}
        />
      ))}
      {props.children}
    </svg>
  );
}
