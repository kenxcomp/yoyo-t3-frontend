import type { ReactNode } from "react";

/** A glass pill. At the `bottom` it floats over the page, as a direct child of the shell. */
export function GlassBar(props: {
  readonly placement?: "inline" | "bottom";
  readonly children: ReactNode;
}) {
  return (
    <div data-yoyo="glass-bar glass" data-placement={props.placement ?? "inline"}>
      {props.children}
    </div>
  );
}
