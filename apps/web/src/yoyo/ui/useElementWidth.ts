import { useState } from "react";

import { observeResize } from "../../lib/observeResize";

/** The width of an element in whole pixels. It is 0 until the first measurement before paint. */
export function useElementWidth() {
  const [width, setWidth] = useState(0);
  const ref = (element: HTMLElement | null) => {
    if (element === null) return;
    return observeResize(element, ([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
  };
  return [ref, width] as const;
}
