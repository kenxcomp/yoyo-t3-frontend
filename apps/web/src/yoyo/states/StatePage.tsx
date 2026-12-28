import type { ReactNode } from "react";

import { BusLine, type BusNode } from "../ui/BusLine";
import type { DotGlyphKind } from "../ui/dots";

const NODE_IDS = ["1", "2", "3", "4", "5"];
const MIDDLE = "3";

const quietNodes = (middle: DotGlyphKind): readonly BusNode[] =>
  NODE_IDS.map((id) => ({ id, kind: id === MIDDLE ? middle : "off" }));

/** A page with one state: the line, one title and what follows. No project is known here. */
export function StatePage(props: {
  /** `asking` lights the wire to the title. */
  readonly line: "quiet" | "running" | "asking" | "broken";
  readonly title?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { line } = props;
  return (
    <div data-yoyo="state">
      <BusLine
        nodes={quietNodes(line === "asking" ? "ask" : line === "running" ? "run" : "off")}
        asking={line === "asking" ? MIDDLE : undefined}
        broken={line === "broken"}
      />
      {props.title === undefined ? null : <h1 data-yoyo="title">{props.title}</h1>}
      {props.children}
    </div>
  );
}

export function StateActions(props: { readonly children: ReactNode }) {
  return <div data-yoyo="actions">{props.children}</div>;
}
