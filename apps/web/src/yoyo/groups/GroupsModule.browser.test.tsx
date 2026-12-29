import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render, type Screen } from "../../../test/render";
import { deliveryKey, type Delivery, type DeliveryPhase } from "../delivery/delivery";
import { HubModule } from "../hub/HubModule";
import { MODULE_START } from "../modulePlace";
import { group, groups, hub, hubData, item, preview, task } from "../testkit/fixtures";
import { moduleContext, noAnswer, turnOnHub } from "../testkit/moduleContext";
import { GroupsModule } from "./GroupsModule";

const button = (screen: Screen, name: string) => screen.getByRole("button", { name, exact: true });
const heading = (screen: Screen, name: string) =>
  screen.getByRole("heading", { level: 1, name, exact: true });
const text = (screen: Screen, value: string) => screen.getByText(value, { exact: true });

const active = item();
const strict = item({
  label: "#13 r2",
  version: "13:2",
  rev: 2,
  strict: true,
  summary: "Approve the billing migration?",
});
const prUrl = "https://example.com/checkout/pull/42";
const focusedTask = task("billing", {
  workerThreadId: "billing-worker",
  state: "needs_user",
  phase: "review",
  branch: "feature/billing",
  commit: "abc123",
  runId: "billing-run-42",
  pr: { url: prUrl, state: "published" },
  steps: [
    { name: "plan", state: "unknown" },
    { name: "implement", state: "done" },
    { name: "review", state: "current" },
    { name: "deliver", state: "open" },
  ],
});
const decision = {
  decisionId: "approve",
  taskId: focusedTask.taskId,
  hubItem: strict.version,
  options: strict.options,
  recommendation: null,
  createdAt: null,
};
const project = group({ tasks: [focusedTask], decisions: [decision] });
const focus = {
  repositoryId: project.repositoryId,
  groupId: project.groupId,
  taskId: focusedTask.taskId,
  decisionId: decision.decisionId,
};
const focusedGroups = groups({ groups: [project], focus });
const hubWithStrict = hub(hubData({ active, queue: [strict] }));
const title = (id: string) => (id === focusedTask.workerThreadId ? "Billing migration" : null);

it("YG-02 sends Go and confirm to the exact queued item version", async () => {
  const context = moduleContext({ threadTitle: title });
  await using screen = await render(
    <GroupsModule {...context} groups={focusedGroups} hub={hubWithStrict} turnOnHub={turnOnHub} />,
  );
  expect(heading(screen, "Billing migration needs your decision").element()).toBeVisible();
  await userEvent.click(button(screen, "Go and confirm").element());
  expect(context.actions.go).toHaveBeenCalledExactlyOnceWith("hub", { item: strict.version });
  expect(
    screen.getByRole("button", { name: /^(Approve|Confirm|Reply)\b/i }).elements(),
  ).toHaveLength(0);
  const place = { ...MODULE_START, ...context.actions.go.mock.calls[0]?.[1] };
  await screen.rerender(
    <HubModule {...context} place={place} hub={hubWithStrict} turnOnHub={turnOnHub} />,
  );
  expect(heading(screen, strict.summary).element()).toBeVisible();
});

it("YG-02 shows the task's stage facts and opens its PR without offering approval", async () => {
  const context = moduleContext({ threadTitle: title });
  await using screen = await render(
    <GroupsModule {...context} groups={focusedGroups} hub={hubWithStrict} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(button(screen, "See details").element());
  expect(context.actions.go).toHaveBeenCalledExactlyOnceWith("groups", {
    group: project.groupId,
    task: focusedTask.taskId,
  });
  const place = { ...MODULE_START, ...context.actions.go.mock.calls[0]?.[1] };
  await screen.rerender(
    <GroupsModule
      {...context}
      place={place}
      groups={focusedGroups}
      hub={hubWithStrict}
      turnOnHub={turnOnHub}
    />,
  );
  expect(heading(screen, "Billing migration").element()).toBeVisible();
  for (const stage of ["Plan", "Build", "Review", "Deliver", "Unknown", "Done", "Now", "Not yet"]) {
    expect(text(screen, stage).elements().length).toBeGreaterThan(0);
  }
  const pr = screen.getByRole("link", { name: "Pull request", exact: true });
  expect(pr.element()).toHaveAttribute("href", prUrl);
  expect(pr.element()).toHaveAttribute("target", "_blank");
  await userEvent.click(text(screen, "Show details").element());
  for (const value of ["Branch", "Commit", "Run", "feature/billing", "abc123", "billing-run-42"]) {
    expect(text(screen, value).element()).toBeVisible();
  }
  expect(
    screen.getByRole("button", { name: /^(Approve|Confirm|Reply)\b/i }).elements(),
  ).toHaveLength(0);

  const missing = {
    ...focusedTask,
    branch: null,
    commit: null,
    runId: null,
    pr: { url: null, state: "unknown" },
  } as const;
  await screen.rerender(
    <GroupsModule
      {...context}
      place={place}
      hub={hubWithStrict}
      groups={groups({ groups: [{ ...project, tasks: [missing] }], focus })}
      turnOnHub={turnOnHub}
    />,
  );
  expect(pr.elements()).toHaveLength(0);
  const details = text(screen, "Show details").element().closest("details");
  expect(details).not.toBeNull();
  expect(details?.textContent?.match(/Unknown/g)).toHaveLength(3);
});

const readyTask = task("Merged checkout", {
  state: "done",
  finished: true,
  settle: { available: true, reason: null },
});
const refusedTask = { ...readyTask, taskId: "Unmerged checkout" };
const uncheckedTask = { ...readyTask, taskId: "Unchecked checkout" };
const wrapGroup = group({ tasks: [readyTask, refusedTask, uncheckedTask] });
const wrapPlace = { ...MODULE_START, wrap: true };
const cleanupTask = {
  repositoryId: wrapGroup.repositoryId,
  groupId: wrapGroup.groupId,
  taskId: readyTask.taskId,
  leadThreadId: wrapGroup.leadThreadId,
};
const cleanupPreview = preview({
  worktrees: [
    {
      path: "/work/checkout-temp",
      branch: "tmp/checkout",
      head: "abc123",
      class: "valid",
      removable: true,
      disposition: null,
      changes: [["M ", "notes.txt"]],
    },
    {
      path: "/work/checkout-gone",
      branch: null,
      head: null,
      class: "missing",
      removable: true,
      disposition: null,
      changes: [],
    },
    {
      path: "/work/checkout-keep",
      branch: "tmp/keep",
      head: "def456",
      class: "valid",
      removable: false,
      disposition: "foreign",
      changes: [],
    },
  ],
  simulators: [{ name: "Checkout test device", removable: true, disposition: null }],
  buildOutputs: [{ name: "/build/checkout-keep", removable: false, disposition: "foreign" }],
});

it("YG-03 includes only checked ready tasks and shows every reported cleanup resource", async () => {
  const context = moduleContext({ place: wrapPlace });
  context.actions.lookAtCleanup.mockImplementation(async ({ taskId }) => {
    if (taskId === readyTask.taskId) return { status: "ready", preview: cleanupPreview };
    if (taskId === refusedTask.taskId)
      return {
        status: "refused",
        reason: "integration_unproven",
        detail: null,
        conversation: "checkout-lead",
      };
    return noAnswer;
  });
  await using screen = await render(
    <GroupsModule
      {...context}
      groups={groups({ groups: [wrapGroup] })}
      hub={hubWithStrict}
      turnOnHub={turnOnHub}
    />,
  );
  expect(heading(screen, "Wrap up 3 finished tasks").element()).toBeVisible();
  for (const { taskId } of [readyTask, refusedTask, uncheckedTask]) {
    const row = screen.getByRole("group", { name: taskId, exact: true });
    expect(row.getByText(taskId, { exact: true }).element()).toBeVisible();
  }
  expect(text(screen, "Not included").elements()).toHaveLength(2);
  expect(text(screen, "The target branch doesn't contain this work.").element()).toBeVisible();
  expect(text(screen, "It couldn't be checked.").element()).toBeVisible();
  expect(button(screen, "Try again").element()).toBeVisible();
  expect(text(screen, "1 uncommitted file in checkout-temp").element()).toBeVisible();
  expect(text(screen, "Some branches can't be listed").element()).toBeVisible();
  expect(
    text(
      screen,
      "Removes up to 1 temporary folder and the temporary branches of these tasks",
    ).element(),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Open conversation", exact: true }).elements(),
  ).toHaveLength(2);
  await userEvent.click(text(screen, "See what is removed").element());
  for (const value of [
    "Removed",
    "Kept",
    "/work/checkout-temp",
    "/work/checkout-gone",
    "/work/checkout-keep",
    "tmp/checkout",
    "tmp/keep",
    "no known branch",
    "Checkout test device",
    "/build/checkout-keep",
  ]) {
    expect(text(screen, value).element()).toBeVisible();
  }
  expect(screen.container.textContent).not.toMatch(/\b\d+\s*(?:bytes?|[kmgt]i?b)\b/i);
  expect(screen.container.textContent).not.toMatch(
    /\b(?:\d+\s+(?:temporary\s+)?branches?|branches?\s*:\s*\d+|(?:branch(?:es)?\s+limit|limit\s+(?:for|of)\s+branches?))\b/i,
  );
  await userEvent.click(button(screen, "Start cleanup").element());
  expect(context.actions.startCleanup).toHaveBeenCalledExactlyOnceWith(
    [{ task: cleanupTask, preview: cleanupPreview, shownAttempt: 0 }],
    expect.any(Function),
  );
});

it.each([
  { phase: { status: "waiting", passedOn: false }, sentence: "Asked for cleanup" },
  { phase: { status: "cleaning_up" }, sentence: "Cleaning up" },
  { phase: { status: "recorded" }, sentence: "Wrapped up" },
  { phase: { status: "not_sent" }, sentence: "Not sent" },
] as const satisfies ReadonlyArray<{ phase: DeliveryPhase; sentence: string }>)(
  "YG-03 shows the cleanup state $sentence",
  async ({ phase, sentence }) => {
    const context = moduleContext({ place: wrapPlace });
    context.actions.lookAtCleanup.mockResolvedValue({ status: "ready", preview: cleanupPreview });
    context.actions.startCleanup.mockImplementation(async (confirmed, onResult) => {
      for (const { task } of confirmed) onResult(task, { status: "sent" });
    });
    const summary = groups({ groups: [{ ...wrapGroup, tasks: [readyTask] }] });
    await using screen = await render(
      <GroupsModule {...context} groups={summary} hub={hubWithStrict} turnOnHub={turnOnHub} />,
    );
    await userEvent.click(button(screen, "Start cleanup").element());
    const key = deliveryKey.settle(cleanupTask, cleanupPreview);
    const delivery: Delivery = {
      key,
      kind: "settle",
      about: { groupId: wrapGroup.groupId, taskId: readyTask.taskId },
      attempt: 1,
      threadId: "checkout-lead",
      text: "Confirm cleanup",
      phase,
    };
    await screen.rerender(
      <GroupsModule
        {...context}
        groups={summary}
        hub={hubWithStrict}
        deliveries={new Map([[key, delivery]])}
        turnOnHub={turnOnHub}
      />,
    );
    expect(text(screen, sentence).element()).toBeVisible();
  },
);
