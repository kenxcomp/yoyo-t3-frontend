import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { groupOf, taskOf } from "../connection/testkit/businessFixtures";
import { openWindowOn, worldOf } from "../connection/testkit/businessSession";
import { bridgeContexts, service } from "../connection/testkit/fixtures";
import { checkoutId, modelsTarget, threadId } from "../connection/testkit/moduleFixtures";
import type { ModelsWrite } from "../writes/write";
import { placeKey } from "./shownRead";
import { checkoutKey, type LocalThread, shownPlace, targetProjects } from "./target";

const repositoryId = bridgeContexts(service.instanceId).repositories[0]!.repositoryId;
const task = taskOf("design", { workerThreadId: "worker", finished: false });
const group = { ...groupOf("design", task), repositoryId, leadThreadId: threadId };
const local = (id: string, usedAt: number, folder = "/sample/repo"): LocalThread => ({
  threadId: id,
  title: id,
  usedAt,
  folder,
  isWorking: false,
  isArchived: false,
});
const threads = [
  local(threadId, 20),
  local("thread-old", 10),
  local("worker", 15),
  local("candidate", 30, "/sample/t3-retry-worktrees/option-a"),
];
const base = bridgeContexts(service.instanceId);
const repo = base.repositories[0]!;
const checkout = repo.checkouts[0]!;
const groups = { groups: [group], focus: null, problems: [] };

it("YT-01 URL, remembered project, newest, gone and Worker use the visible conversations", () => {
  const projects = targetProjects(
    {
      repositories: [
        {
          ...repo,
          checkouts: [
            { ...checkout, threads: [...checkout.threads, "worker", "candidate"] },
            { ...checkout, checkoutId: "candidate-only", threads: ["candidate"] },
            { ...checkout, checkoutId: "empty-checkout", threads: [] },
          ],
        },
      ],
    },
    threads,
  );
  expect(
    projects.map((project) => ({
      id: project.checkoutId,
      threads: project.conversations.map((thread) => thread.threadId),
    })),
  ).toEqual([
    { id: checkoutId, threads: [threadId, "worker", "thread-old"] },
    { id: "empty-checkout", threads: [] },
  ]);
  const choose = (
    thread: string | null,
    last: { checkoutId: string } | { threadId: string } | null = null,
  ) =>
    shownPlace({ projects, groups, wanted: { thread, task: null }, threadTitle: (id) => id, last });
  expect(choose("thread-old", { checkoutId: "empty-checkout" })).toMatchObject({
    conversation: { threadId: "thread-old" },
    isGone: false,
  });
  expect(choose(null, { checkoutId: "empty-checkout" })).toMatchObject({
    project: { checkoutId: "empty-checkout" },
    conversation: null,
  });
  expect(choose(null, { threadId: "thread-old" })).toMatchObject({
    conversation: { threadId: "thread-old" },
  });
  expect(choose(null)).toMatchObject({ conversation: { threadId }, isGone: false });
  expect(choose("worker")).toMatchObject({ conversation: { threadId }, taskId: task.taskId });
  for (const gone of ["candidate", "unlisted"]) {
    expect(choose(gone, { threadId: "thread-old" })).toMatchObject({
      conversation: { threadId: "thread-old" },
      isGone: true,
    });
  }
});

it("YT-01 a checkout keeps its key in the next instance and shares it with no other one", () => {
  const app = { projectId: "app", title: null };
  const contextsOf = (instance: string, inMain: ReadonlyArray<typeof app> = [app]) => {
    const of = (id: string, name: string, projects: ReadonlyArray<typeof app>) => ({
      ...checkout,
      checkoutId: `${instance}-${id}`,
      name,
      projects,
    });
    return {
      repositories: [
        // The conversations of the worktree bring the project of the main checkout along.
        { ...repo, checkouts: [of("main", "app", inMain), of("worktree", "topic", [app])] },
        { ...repo, name: "Other", checkouts: [of("other", "app", [])] },
        { ...repo, name: "Twin", checkouts: [of("twin-1", "app", [])] },
        { ...repo, name: "Twin", checkouts: [of("twin-2", "app", [])] },
      ],
    };
  };
  const keysOf = (instance: string) =>
    ["main", "worktree", "other", "twin-1", "twin-2"].map((id) =>
      checkoutKey(contextsOf(instance), `${instance}-${id}`),
    );
  expect(keysOf("second").slice(0, 3)).toEqual(keysOf("first").slice(0, 3));
  expect(new Set(keysOf("first")).size).toBe(5);
  // A second project in the same folder changes nothing.
  const more = contextsOf("first", [{ projectId: "a-smaller-id", title: null }, app]);
  expect(checkoutKey(more, "first-main")).toBe(keysOf("first")[0]);
  // Nothing tells these apart, so they are remembered only as long as their IDs.
  expect(keysOf("first").slice(3)).toEqual(["first-twin-1", "first-twin-2"]);
});

it("YT-01 two folders of one repository are two places without a conversation", () => {
  const [project] = targetProjects(base, []);
  const keyOf = (folder: string) =>
    placeKey(
      { part: null, task: null },
      {
        project: { ...project!, folder },
        conversation: null,
        group: null,
        taskId: null,
        isGone: false,
      },
    );
  expect(keyOf("repo")).not.toBe(keyOf("topic"));
});

it.effect.each([
  { ...group, leadThreadId: "thread-old" },
  { ...group, status: "closed" as const },
])(
  "YT-01 moved or closed Worker group stops the task write ($leadThreadId, $status)",
  (replacement) =>
    Effect.gen(function* () {
      const w = yield* openWindowOn(worldOf(), modelsTarget);
      const { journal } = w.bridge;
      w.bridge.state.groups = groups;
      yield* w.session.refreshGroups;
      w.bridge.state.groups = { ...groups, groups: [replacement] };
      const target = { ...modelsTarget, threadId, taskId: task.taskId };
      const request = {
        module: "models",
        target,
        instanceId: service.instanceId,
        expected: "models-1",
        conversation: threadId,
        threadScope: threadId,
        task: { repositoryId, groupId: group.groupId, leadThreadId: threadId, taskId: task.taskId },
        change: { action: "preset.delete", params: { name: "Release" } },
      } satisfies ModelsWrite;
      expect(yield* w.session.writes.write(request)).toEqual({ status: "changed" });
      expect(
        yield* w.session.writes.write({
          ...request,
          task: null,
          threadScope: null,
          target: modelsTarget,
        }),
      ).toMatchObject({ status: "done" });
      expect(journal.posts).toMatchObject([
        { target: { checkoutId, threadId: null, taskId: null } },
      ]);
      expect(journal.effects).toEqual(journal.posts);
    }),
);

it.effect("YT-02 rechecks the conversation role before a project model write", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), modelsTarget);
    const { journal } = w.bridge;
    journal.data.models = {
      ...journal.data.models,
      scope: { threadId, threadScope: group.groupId, role: "lead" },
    };
    yield* w.session.refreshTargets([modelsTarget]);
    journal.data.models = {
      ...journal.data.models,
      scope: { threadId, threadScope: group.groupId, role: "dispatcher" },
    };
    const request = {
      module: "models",
      target: modelsTarget,
      instanceId: service.instanceId,
      expected: "models-1",
      conversation: threadId,
      threadScope: null,
      task: null,
      change: { action: "preset.delete", params: { name: "Release" } },
    } satisfies ModelsWrite;
    expect(yield* w.session.writes.write(request)).toEqual({ status: "dispatcher", link: null });
    expect(
      journal.reads.some(
        ({ url, path }) =>
          path === "/v1/models" && new URL(url).searchParams.get("threadId") === threadId,
      ),
    ).toBe(true);
    journal.data.models = {
      ...journal.data.models,
      scope: { threadId, threadScope: group.groupId, role: "lead" },
    };
    expect(yield* w.session.writes.write(request)).toMatchObject({ status: "done" });
    expect(journal.posts).toHaveLength(1);
    expect(journal.effects).toEqual(journal.posts);
  }),
);
