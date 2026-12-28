import type { ReactNode } from "react";

/** A short note at the bottom of the page. Keep it mounted, so that a new text is announced. */
export function YoyoToast(props: { readonly children: ReactNode }) {
  return (
    <div role="status">
      {props.children ? <div data-yoyo="toast glass">{props.children}</div> : null}
    </div>
  );
}
