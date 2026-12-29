import type { ReactNode } from "react";

import { StageTrack } from "../ui/StageTrack";
import { ModuleTitle } from "../ui/ModuleFrame";

/** A page without a task: the track at rest, one title and what follows. */
export function TrackState(props: {
  /** What the track says while the page has no title. */
  readonly label?: string;
  readonly title?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div data-yoyo="state">
      <div data-yoyo="stages">
        <StageTrack large at={-1} state="still" label={props.label} />
      </div>
      {props.title === undefined ? null : <ModuleTitle>{props.title}</ModuleTitle>}
      {props.children}
    </div>
  );
}
