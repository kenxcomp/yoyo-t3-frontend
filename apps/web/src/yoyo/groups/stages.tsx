import { GROUP_STEPS, type GroupTask } from "@t3tools/yoyo-link/groups";
import { useMessages } from "gt-react";

import { type StageState, type StageStep, StageTrack } from "../ui/StageTrack";
import { STAGE_LABELS, UNKNOWN } from "./groupsCopy";

/** The four stages in their fixed order. A stage that the bridge leaves out is unknown. */
export const stepsOf = (task: GroupTask | null): ReadonlyArray<StageStep> =>
  GROUP_STEPS.map((name) => task?.steps.find((step) => step.name === name)?.state ?? "unknown");

const TRACK_STATES: Record<GroupTask["state"], StageState> = {
  needs_user: "ask",
  waiting: "hold",
  running: "run",
  done: "done",
  unknown: "still",
};

/** The small track of a row. Only the task in focus has the signal color. */
export function TaskTrack({ task }: { readonly task: GroupTask }) {
  const steps = stepsOf(task);
  const state = TRACK_STATES[task.state];
  return (
    <StageTrack
      at={steps.indexOf("current")}
      state={state === "ask" ? "still" : state}
      steps={steps}
    />
  );
}

/** The track over the full column with the names of its stages. */
export function LargeTaskTrack({ task }: { readonly task: GroupTask }) {
  const m = useMessages();
  const steps = stepsOf(task);
  return (
    <div data-yoyo="stages">
      <StageTrack
        large
        at={steps.indexOf("current")}
        state={TRACK_STATES[task.state]}
        steps={steps}
      />
      <div data-yoyo="stage-labels">
        {GROUP_STEPS.map((name, index) => (
          <div key={name} data-current={steps[index] === "current" ? "" : undefined}>
            <span>{m(STAGE_LABELS[index])}</span>
            {steps[index] === "unknown" ? (
              <>
                {" "}
                <small>{m(UNKNOWN)}</small>
              </>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
