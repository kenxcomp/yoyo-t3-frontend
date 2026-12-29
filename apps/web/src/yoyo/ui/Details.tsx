import type { ReactNode } from "react";

import { Chevron } from "./Chevron";

/** Facts that most people do not need. */
export function Details(props: { readonly summary: ReactNode; readonly children: ReactNode }) {
  return (
    <details data-yoyo="details more">
      <summary data-yoyo="text">
        {props.summary}
        <Chevron />
      </summary>
      <div>{props.children}</div>
    </details>
  );
}
