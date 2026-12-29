import { MODEL_LAYERS, type ModelLayer } from "@t3tools/yoyo-link/models";

import { type Dot, Dots } from "../ui/dots";
import type { RoleOrigin } from "./modelsView";

/** Which of the four layers a value comes from. The big dot is that layer. */
export function Origin(props: {
  readonly origin: RoleOrigin;
  readonly layer: ModelLayer;
  readonly isChanged: boolean;
  /** What the drawing says, for the mouse. */
  readonly text: string;
}) {
  const shown = MODEL_LAYERS.indexOf(props.layer);
  const dots = MODEL_LAYERS.map((layer, index): Dot => {
    const place = { x: 4 + 10 * index, y: 4 };
    if (layer === props.origin) {
      return { ...place, r: 3, tone: props.isChanged ? "signal" : "ink" };
    }
    return { ...place, r: 1.4, tone: index <= shown ? "soft" : "faint" };
  });
  return (
    <Dots width={38} height={8} dots={dots}>
      <title>{props.text}</title>
    </Dots>
  );
}
