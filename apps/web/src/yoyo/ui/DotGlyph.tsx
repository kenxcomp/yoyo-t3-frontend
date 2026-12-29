import { Dots, glyphDots, type DotGlyphKind, type DotTone } from "./dots";

const TONES: Record<DotGlyphKind, DotTone> = {
  idle: "soft",
  run: "ink",
  ask: "signal",
  done: "ink",
  off: "soft",
  hold: "ink",
  hub: "ink",
};

export function DotGlyph(props: {
  readonly kind: DotGlyphKind;
  readonly tone?: DotTone;
  readonly className?: string;
}) {
  const dots = glyphDots({
    kind: props.kind,
    x: 10,
    y: 10,
    pitch: 4,
    r: 1.5,
    tone: props.tone ?? TONES[props.kind],
  });
  return <Dots width={20} height={20} dots={dots} className={props.className} />;
}
