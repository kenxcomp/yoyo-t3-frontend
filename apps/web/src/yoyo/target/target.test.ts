import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { groupOf, taskOf } from "../connection/testkit/businessFixtures";
import { openWindowOn, worldOf } from "../connection/testkit/businessSession";
import { bridgeContexts, service } from "../connection/testkit/fixtures";
import { checkoutId, modelsTarget, threadId } from "../connection/testkit/moduleFixtures";
import type { ModelsWrite } from "../writes/write";
import { placeKey } from "./shownRead";
import { type LocalThread, nextCheckoutKeys, shownPlace, targetProjects } from "./target";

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
  const listingOf = (...checkouts: ReadonlyArray<readonly [id: string, repository: string]>) => ({
    repositories: checkouts.map(([checkoutId, name]) => ({
      ...repo,
      name,
      checkouts: [{ ...checkout, checkoutId, name: "app" }],
    })),
  });
  const first = nextCheckoutKeys(new Map(), listingOf(["main-1", "Sample"], ["other-1", "Other"]));
  const next = nextCheckoutKeys(new Map(), listingOf(["main-2", "Sample"], ["other-2", "Other"]));
  expect(next.get("main-2")).toBe(first.get("main-1"));
  expect(next.get("other-2")).toBe(first.get("other-1"));
  expect(first.get("main-1")).not.toBe(first.get("other-1"));

  // Nothing tells these apart, so they are remembered only as long as their IDs.
  const twins = nextCheckoutKeys(new Map(), listingOf(["twin-1", "Twin"], ["twin-2", "Twin"]));
  expect([...twins.values()]).toEqual(["twin-1", "twin-2"]);
  // Neither takes the names once the other one is gone, and one that comes alone does not either.
  expect(nextCheckoutKeys(twins, listingOf(["twin-1", "Twin"])).get("twin-1")).toBe("twin-1");
  const later = nextCheckoutKeys(first, listingOf(["main-3", "Sample"]));
  expect(later.get("main-3")).toBe("main-3");
});

it.effect("YT-01 a checkout keeps its key while another one of the same name comes and goes", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const home = { checkoutId, path: "/sample/repo-worktree" };
    const twin = { checkoutId: "twin", path: "/older/repo-worktree" };
    world.bridge.state.checkouts = [home];
    const w = yield* openWindowOn(world, modelsTarget);
    const list = Effect.fnUntraced(function* (...checkouts: ReadonlyArray<typeof home>) {
      world.bridge.state.checkouts = checkouts;
      yield* w.session.refreshTargets([]);
      const state = yield* w.test.state(
        (now) =>
          now.status === "ready" &&
          now.view.contexts.repositories[0]?.checkouts.length === checkouts.length,
      );
      return state.status === "ready" ? state.view.checkoutKeys : new Map<string, string>();
    });
    const alone = (yield* list(home)).get(checkoutId);
    expect(alone).toBe(JSON.stringify(["Sample", "repo-worktree"]));
    const both = yield* list(home, twin);
    expect([both.get(checkoutId), both.get("twin")]).toEqual([alone, "twin"]);
    expect((yield* list(home)).get(checkoutId)).toBe(alone);
  }),
);

it.effect("YT-01 no clone takes the key of another one after a restart of the bridge", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { state } = world.bridge;
    const home = { checkoutId, path: "/sample/repo-worktree" };
    const twin = { checkoutId: "twin", path: "/older/repo-worktree", repositoryId: "second-clone" };
    state.checkouts = [home];
    const w = yield* openWindowOn(world, modelsTarget);
    state.checkouts = [home, twin];
    yield* w.session.refreshTargets([]);
    yield* w.test.state(
      (now) => now.status === "ready" && now.view.contexts.repositories.length === 2,
    );
    const { protocol, socket } = w.paired;
    // The second clone comes back alone, and then both do.
    for (const listed of [[twin], [home, twin]]) {
      state.instanceId += "-next";
      const { instanceId } = state;
      const idOf = (place: { readonly checkoutId: string }) => `${place.checkoutId}:${instanceId}`;
      state.checkouts = listed.map((place) => ({ ...place, checkoutId: idOf(place) }));
      const started = { ...service, instanceId };
      w.test.setService(started);
      yield* socket.send({ type: "lease_ended", reason: "renewal_failed" });
      const { requestNonce } = yield* protocol.connect;
      yield* socket.send(yield* protocol.credential(requestNonce, { service: started }));
      const shown = yield* w.test.state(
        (now) => now.status === "ready" && now.view.instanceId === instanceId,
      );
      const keys = shown.status === "ready" ? shown.view.checkoutKeys : null;
      expect(keys).toEqual(new Map(listed.map((place) => [idOf(place), idOf(place)])));
    }
  }),
);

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
