import type { ReactNode } from "react";

import { BusLine, type BusNode } from "../ui/BusLine";
import type { DotGlyphKind } from "../ui/dots";
import { ModuleTitle } from "../ui/ModuleFrame";

const NODE_IDS = ["1", "2", "3", "4", "5"];
const MIDDLE = "3";

const quietNodes = (middle: DotGlyphKind): readonly BusNode[] =>
  NODE_IDS.map((id) => ({ id, kind: id === MIDDLE ? middle : "off" }));

/** A page with one state: the line, one title and what follows. No project is known here. */
export function StatePage(props: {
  /** `asking` lights the wire to the title. */
  readonly line: "quiet" | "running" | "asking" | "broken";
  /** What the line says while the page has no title. */
  readonly label?: string;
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
        label={props.label}
      />
      {props.title === undefined ? null : <ModuleTitle>{props.title}</ModuleTitle>}
      {props.children}
    </div>
  );
}

export function StateActions(props: { readonly children: ReactNode }) {
  return <div data-yoyo="actions">{props.children}</div>;
}
