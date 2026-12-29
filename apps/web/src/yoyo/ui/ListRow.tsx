import type { ReactNode } from "react";

import { Chevron } from "./Chevron";

interface RowContent {
  /** A glyph, or the track of a task. */
  readonly mark: ReactNode;
  readonly text: ReactNode;
  /** Small text after `text`. */
  readonly note?: ReactNode;
  /** The state at the right. */
  readonly state?: ReactNode;
  /** The text is in the quiet color. */
  readonly quiet?: boolean;
  /** `track` makes room for the track of a task. */
  readonly shape?: "glyph" | "track";
}

function Cells({ mark, text, note, state }: RowContent) {
  return (
    <>
      <span>{mark}</span>
      <span data-yoyo="row-text">
        <span>{text}</span>
        {note === undefined || note === null ? null : (
          <>
            {" "}
            <small>{note}</small>
          </>
        )}
      </span>
      <span data-yoyo="row-state">{state}</span>
    </>
  );
}

/** One line of a list. With `onClick` it is a button that leads somewhere. */
export function ListRow({ onClick, ...row }: RowContent & { readonly onClick?: () => void }) {
  const look = {
    "data-yoyo": "row",
    "data-shape": row.shape,
    "data-quiet": row.quiet === true ? "" : undefined,
  };
  return onClick === undefined ? (
    <div {...look}>
      <Cells {...row} />
    </div>
  ) : (
    <button type="button" {...look} onClick={onClick}>
      <Cells {...row} />
      <Chevron />
    </button>
  );
}

/** A line that opens its own details. */
export function DetailsRow({ children, ...row }: RowContent & { readonly children: ReactNode }) {
  return (
    <details data-yoyo="details-row">
      <summary data-yoyo="row" data-quiet={row.quiet === true ? "" : undefined}>
        <Cells {...row} />
        <Chevron />
      </summary>
      <div data-yoyo="row-body">{children}</div>
    </details>
  );
}
