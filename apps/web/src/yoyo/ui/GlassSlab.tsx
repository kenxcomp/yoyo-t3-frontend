import type { ReactNode } from "react";

/** The glass that holds the answer to the one question of a page. `aura` gives it the focus. */
export function GlassSlab(props: { readonly aura?: boolean; readonly children: ReactNode }) {
  return (
    <div data-yoyo="slab-wrap">
      {props.aura === true ? <div data-yoyo="slab-aura" /> : null}
      <div data-yoyo="slab glass">{props.children}</div>
    </div>
  );
}
