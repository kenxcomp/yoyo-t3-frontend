import type { ReactNode } from "react";

/** A list below the main part of a page. `action` stands at the right of the caption. */
export function Section(props: {
  readonly caption?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section data-yoyo="section">
      {props.caption === undefined ? null : (
        <div data-yoyo="caption">
          <span>{props.caption}</span>
          {props.action}
        </div>
      )}
      {props.children}
    </section>
  );
}
