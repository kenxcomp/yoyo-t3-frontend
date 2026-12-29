import { expect, it } from "vite-plus/test";

import { group, groups, hub, hubData, item, task } from "../testkit/fixtures";
import { groupsView } from "./groupsView";

it("YG-01 uses the bridge focus, names and order while assigning each task to its lists", () => {
  const confirmation = item({ strict: true });
  const waiting = task("waiting-task", {
    state: "waiting",
    settle: { available: true, reason: null },
    reason: { code: "command_held", text: "Waiting for a stopped command." },
  });
  const unknown = task("unknown-task", {
    state: "unknown",
    phase: "unknown",
    steps: [{ name: "plan", state: "unknown" }],
    workerThreadId: "unknown-thread",
    reason: { code: "no_evidence", text: "No evidence." },
  });
  const finished = task("finished-task", {
    state: "done",
    finished: true,
    settle: { available: false, reason: "remote_task" },
  });
  const focused = task("focus-task", { state: "needs_user", workerThreadId: "focus-thread" });
  const groupDecision = {
    decisionId: "lead-choice",
    taskId: null,
    options: ["Wait"],
    recommendation: null,
    createdAt: null,
    hubItem: null,
  };
  const other = group({
    groupId: "inventory",
    project: "7577c3e4-ef18-4548-b9ef-4230159fb0bf",
    branch: "release",
    tasks: [waiting, unknown, finished],
    decisions: [groupDecision],
  });
  const focusDecision = {
    ...groupDecision,
    decisionId: "preferred",
    taskId: focused.taskId,
    hubItem: confirmation.version,
  };
  const focusGroup = group({ decisions: [focusDecision], tasks: [focused] });
  const view = groupsView({
    groups: groups({
      groups: [other, focusGroup],
      focus: {
        repositoryId: focusGroup.repositoryId,
        groupId: focusGroup.groupId,
        taskId: focused.taskId,
        decisionId: focusDecision.decisionId,
      },
    }),
    hub: hub(hubData({ queue: [confirmation] })),
    threadTitle: (id) =>
      ({ "focus-thread": "Confirm rollout", "unknown-thread": "Update inventory" })[id] ?? null,
  });
  expect(view.page).toBe("overview");
  expect(view.focus).toMatchObject({
    name: "Confirm rollout",
    decision: focusDecision,
    task: focused,
    way: { to: "hub", version: confirmation.version, strict: true },
  });
  expect(view.decisions).toEqual([
    expect.objectContaining({
      group: other,
      decision: groupDecision,
      task: null,
      way: { to: "lead" },
    }),
  ]);
  expect(view.decisions[0]?.name).toBe("checkout-web · release");
  expect(view.decisions[0]?.name).toContain("release");
  expect(view.inProgress).toEqual([
    { name: waiting.taskId, group: other, task: waiting },
    { name: "Update inventory", group: other, task: unknown },
  ]);
  expect(view.finished).toEqual([{ name: finished.taskId, group: other, task: finished }]);
  expect(view.wrapUp).toEqual([{ name: waiting.taskId, group: other, task: waiting }]);
  expect(view.counts).toEqual({ running: 0, waiting: 1, unknown: 1 });
  expect(view.calm).toBe("quiet");
});

it.each([
  { state: "running", complete: true, calm: "moving" },
  { state: "waiting", complete: true, calm: "moving" },
  { state: "unknown", complete: true, calm: "quiet" },
  { state: "running", complete: false, calm: "quiet" },
] as const)(
  "YG-01 derives the headline from $state with complete=$complete",
  ({ state, complete, calm }) => {
    const project = group({ tasks: [task("running-task", { state })] });
    const view = groupsView({
      groups: {
        ...groups({
          groups: [project],
          focus: {
            repositoryId: project.repositoryId,
            groupId: project.groupId,
            taskId: null,
            decisionId: "missing",
          },
        }),
        complete,
      },
      hub: hub(),
      threadTitle: () => null,
    });
    expect(view).toMatchObject({ page: "overview", focus: null, calm });
  },
);
