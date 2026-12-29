import type { GroupDecision, GroupTask, ProjectGroup } from "@t3tools/yoyo-link/groups";

import type { YoyoGroupsSummary, YoyoHubSummary } from "../connection/model";

export interface TaskRow {
  /** The title of the worker's thread, otherwise the task ID. */
  readonly name: string;
  readonly group: ProjectGroup;
  readonly task: GroupTask;
}

export interface DecisionRow {
  /** The name of the task. Without a task: the project and the branch. */
  readonly name: string;
  readonly group: ProjectGroup;
  readonly decision: GroupDecision;
  readonly task: GroupTask | null;
  /** The only place where the decision can be answered. */
  readonly way:
    | { readonly to: "hub"; readonly version: string; readonly strict: boolean }
    | { readonly to: "lead" };
}

export interface GroupsView {
  /** `incomplete` if nothing is listed, but a part of the lists is missing. */
  readonly page: "overview" | "empty" | "incomplete" | "unreadable";
  readonly focus: DecisionRow | null;
  /** The headline without a focus. `moving` needs a complete read without an unknown state. */
  readonly calm: "moving" | "quiet";
  /** Open decisions that neither the focus nor a row of `inProgress` stands for. */
  readonly decisions: ReadonlyArray<DecisionRow>;
  /** Unfinished tasks of active groups, without the one in focus. */
  readonly inProgress: ReadonlyArray<TaskRow>;
  /** Finished tasks that can't be wrapped up and are not settled. */
  readonly finished: ReadonlyArray<TaskRow>;
  /** Tasks with `settle.available`, also if their state is `running` or `waiting`. */
  readonly wrapUp: ReadonlyArray<TaskRow>;
  /** Tasks of active groups, including the one in focus. */
  readonly counts: {
    readonly running: number;
    readonly waiting: number;
    readonly unknown: number;
  };
  /** The scopes of records that can't be read. */
  readonly unreadable: ReadonlyArray<string>;
}

export const groupsView = (_input: {
  readonly groups: YoyoGroupsSummary;
  readonly hub: YoyoHubSummary;
  readonly threadTitle: (threadId: string) => string | null;
}): GroupsView => ({
  page: "unreadable",
  focus: null,
  calm: "quiet",
  decisions: [],
  inProgress: [],
  finished: [],
  wrapUp: [],
  counts: { running: 0, waiting: 0, unknown: 0 },
  unreadable: [],
});
