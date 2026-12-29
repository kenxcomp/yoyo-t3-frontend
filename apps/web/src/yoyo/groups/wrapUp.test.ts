import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { groupOf, previewOf, taskOf } from "../connection/testkit/businessFixtures";
import { openWindow, worldOf } from "../connection/testkit/businessSession";
import type { CleanupTask, SubmitResult } from "../delivery/delivery";
import type { ConfirmedCleanup } from "./wrapUp";

const cleanupOf = (groupId: string, taskId: string) => {
  const row = taskOf(taskId);
  const group = groupOf(groupId, row);
  const task: CleanupTask = {
    groupId,
    taskId,
    repositoryId: group.repositoryId,
    leadThreadId: group.leadThreadId,
  };
  return { group, row, task, preview: previewOf(row) };
};

it.effect("YG-04 a changed preview, late refusal, and moved lead stop only their own task", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const cases = ["changed", "ready-a", "refused", "moved", "ready-b"].map((id) =>
      cleanupOf(id, id),
    );
    w.bridge.state.groups = { groups: cases.map(({ group }) => group), focus: null, problems: [] };
    yield* w.session.refreshGroups;
    const confirmed: ConfirmedCleanup[] = [];
    for (const { task, preview } of cases) {
      w.bridge.previews.set(task.taskId, preview);
      const result = yield* w.session.wrapUp.look(task);
      expect(result).toEqual({ status: "ready", preview });
      if (result.status !== "ready") throw new Error("Expected a ready cleanup preview");
      expect(result.preview).not.toHaveProperty("size");
      confirmed.push({ task, preview: result.preview, shownAttempt: 0 });
    }
    const original = w.bridge.previews.get("changed");
    if (!original) throw new Error("Missing fixture preview");
    const changed = { ...original, digest: "c".repeat(64), changes: [[" M", "uncommitted.ts"]] };
    w.bridge.previews.set("changed", changed);
    w.bridge.cleanupRefusals.set("refused", "task_unfinished");
    w.bridge.hooks.afterAction = (call, response) => {
      if (call.action === "settle.instruction" && call.target.taskId === "moved") {
        w.bridge.state.groups = {
          ...w.bridge.state.groups,
          groups: w.bridge.state.groups.groups.map((group) =>
            group.groupId === "moved" ? { ...group, leadThreadId: "replacement-lead" } : group,
          ),
        };
      }
      return response;
    };
    const results: Array<{ id: string; result: SubmitResult }> = [];
    yield* w.session.wrapUp.start(confirmed, (task, result) =>
      results.push({ id: task.taskId, result }),
    );
    expect(results).toMatchObject([
      { id: "changed", result: { status: "cleanup_changed", preview: changed } },
      { id: "ready-a", result: { status: "sent" } },
      {
        id: "refused",
        result: {
          status: "refused",
          reason: "owner_refused",
          detail: "task_unfinished",
          conversation: "lead-refused",
        },
      },
      { id: "moved", result: { status: "refused", reason: "target_moved" } },
      { id: "ready-b", result: { status: "sent" } },
    ]);
    expect(w.threads.sends.map(({ threadId }) => threadId)).toEqual([
      "lead-ready-a",
      "lead-ready-b",
    ]);
    expect(w.threads.sends.map(({ text }) => text)).toEqual(
      w.bridge.instructions
        .filter(({ threadId }) => threadId === "lead-ready-a" || threadId === "lead-ready-b")
        .map(({ text }) => text),
    );
  }),
);

it.effect.each(["command_queued", "command_held", "cleanup_requested"])(
  "YD-07 a replacement lead with %s cannot start a second cleanup",
  (code) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      const { group, row, task, preview } = cleanupOf("cleanup", "task");
      w.bridge.state.groups = { groups: [group], focus: null, problems: [] };
      w.bridge.previews.set(task.taskId, preview);
      yield* w.session.refreshGroups;
      const submission = { kind: "settle", task, preview, shownAttempt: 0 } as const;
      yield* w.accept(submission);
      const endedAt = yield* Clock.currentTimeMillis;
      w.threads.behavior.find = () => ({
        status: "found",
        text: "Cleanup",
        run: { state: "ended", endedAt },
      });
      const moved = {
        ...group,
        leadThreadId: "replacement-lead",
        tasks: [{ ...row, state: "waiting" as const, reason: { code, text: code } }],
      };
      w.bridge.state.groups = { ...w.bridge.state.groups, groups: [moved] };
      yield* TestClock.adjust(140_000);
      expect([...w.store.rows.values()]).toMatchObject([{ ended: null }]);
      if (code === "cleanup_requested")
        expect(yield* w.phase(submission)).toEqual({ status: "cleaning_up" });
      const replacement = { ...task, leadThreadId: moved.leadThreadId };
      expect(yield* w.submit({ ...submission, task: replacement, shownAttempt: 1 })).toEqual({
        status: "already",
      });
      w.bridge.state.groups = {
        ...w.bridge.state.groups,
        groups: [{ ...moved, tasks: [{ ...row, reason: { code: "settled", text: "Settled" } }] }],
      };
      yield* TestClock.adjust(10_000);
      expect(yield* w.phase(submission)).toEqual({ status: "recorded" });
      expect(w.threads.sends.map(({ threadId }) => threadId)).toEqual(["lead-cleanup"]);
    }),
);
