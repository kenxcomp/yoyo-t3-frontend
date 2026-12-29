import type { ReactNode } from "react";

import { Chevron } from "./Chevron";

export function BackLink(props: { readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button type="button" data-yoyo="back" onClick={props.onClick}>
      <Chevron />
      {props.children}
    </button>
  );
}
