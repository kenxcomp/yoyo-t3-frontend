import type { GroupDecision, GroupTask, ProjectGroup } from "@t3tools/yoyo-link/groups";

import type { YoyoGroupsSummary, YoyoHubSummary } from "../connection/model";
import { isUnreadable, openItems } from "../hub/hubView";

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

type ThreadTitle = (threadId: string) => string | null;

const taskName = (task: GroupTask, threadTitle: ThreadTitle): string =>
  (task.workerThreadId === null ? null : threadTitle(task.workerThreadId)) ?? task.taskId;

const wayOf = (decision: GroupDecision, hub: YoyoHubSummary): DecisionRow["way"] => {
  const version = decision.hubItem;
  if (version === null) return { to: "lead" };
  return {
    to: "hub",
    version,
    strict: openItems(hub).some((item) => item.version === version && item.strict),
  };
};

/** The decisions of a task, with the only place where each can be answered. */
export const decisionsOf = (
  group: ProjectGroup,
  hub: YoyoHubSummary,
  threadTitle: ThreadTitle,
): ReadonlyArray<DecisionRow> =>
  group.decisions.map((decision) => {
    const task = group.tasks.find((row) => row.taskId === decision.taskId) ?? null;
    const name =
      task !== null
        ? taskName(task, threadTitle)
        : (decision.taskId ??
          [group.project ?? group.repository, group.branch].filter(Boolean).join(" · "));
    return { name, group, decision, task, way: wayOf(decision, hub) };
  });

const sameTask = (a: TaskRow, b: DecisionRow | null): boolean =>
  b !== null && a.group === b.group && a.task === b.task;

export const groupsView = ({
  groups: summary,
  hub,
  threadTitle,
}: {
  readonly groups: YoyoGroupsSummary;
  readonly hub: YoyoHubSummary;
  readonly threadTitle: ThreadTitle;
}): GroupsView => {
  const { data, status } = summary;
  // A state that this page does not know is no proof that the group is closed.
  const groups = data?.groups.filter((group) => group.status !== "closed") ?? [];
  const tasks = groups.flatMap((group) =>
    group.tasks.map((task): TaskRow => ({ name: taskName(task, threadTitle), group, task })),
  );
  const asked = groups.flatMap((group) => decisionsOf(group, hub, threadTitle));
  const wanted = data?.focus ?? null;
  const focus =
    asked.find(
      ({ group, decision }) =>
        group.repositoryId === wanted?.repositoryId &&
        group.groupId === wanted.groupId &&
        decision.decisionId === wanted.decisionId,
    ) ?? null;
  const inProgress = tasks.filter((row) => !row.task.finished && !sameTask(row, focus));
  const decisions = asked.filter(
    (row) => row !== focus && !inProgress.some((other) => sameTask(other, row)),
  );
  const finished = tasks.filter(
    ({ task }) => task.finished && !task.settle.available && task.reason.code !== "settled",
  );
  const wrapUp = tasks.filter(({ task }) => task.settle.available);
  const count = (state: GroupTask["state"]) =>
    tasks.filter(({ task }) => task.state === state).length;
  const counts = {
    running: count("running"),
    waiting: count("waiting"),
    unknown: count("unknown"),
  };
  const isListed =
    focus !== null || [decisions, inProgress, finished, wrapUp].some((rows) => rows.length > 0);
  const isWhole = summary.complete && status !== "partial";
  return {
    page:
      isUnreadable(status) || data === null
        ? "unreadable"
        : isListed
          ? "overview"
          : isWhole
            ? "empty"
            : "incomplete",
    focus,
    calm:
      counts.running + counts.waiting > 0 &&
      counts.unknown === 0 &&
      summary.complete &&
      status === "ok"
        ? "moving"
        : "quiet",
    decisions,
    inProgress,
    finished,
    wrapUp,
    counts,
    unreadable: data?.problems.map(({ scope }) => scope) ?? [],
  };
};
