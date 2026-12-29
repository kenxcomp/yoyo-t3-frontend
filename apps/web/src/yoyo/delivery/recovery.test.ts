import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { fakeBusinessBridge } from "../connection/testkit/businessBridge";
import {
  groupOf,
  hubOf,
  itemOf,
  previewOf,
  requestOf,
  taskOf,
} from "../connection/testkit/businessFixtures";
import {
  answerTo,
  awaitMilestone,
  checkAgain,
  holdInstruction,
  openWindow,
  wireError,
  worldOf,
} from "../connection/testkit/businessSession";
import { type Submission, submissionKey } from "./delivery";

type Window = Effect.Success<ReturnType<typeof openWindow>>;

const generic = "OrchestratorDispatchError";
const failSends = ({ threads }: Pick<Window, "threads">) => {
  threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, generic));
};
const deliveryIn = (window: Window, submission: Submission) =>
  SubscriptionRef.get(window.session.deliveries.state).pipe(
    Effect.map((deliveries) => deliveries.get(submissionKey(submission))),
  );

const cleanupWorld = () => {
  const row = taskOf("task");
  const group = groupOf("cleanup", row);
  const world = worldOf();
  world.bridge.state.groups = { groups: [group], focus: null, problems: [] };
  world.bridge.previews.set(row.taskId, previewOf(row));
  const task = {
    repositoryId: group.repositoryId,
    groupId: group.groupId,
    taskId: row.taskId,
    leadThreadId: group.leadThreadId,
  };
  const submission = {
    kind: "settle",
    task,
    preview: previewOf(row),
    shownAttempt: 0,
  } satisfies Submission;
  return { world, group, row, submission };
};

it.effect("continuing a request that then asks its first question is recorded", () =>
  Effect.gen(function* () {
    const stopped = requestOf(13, { continuation: "resume", prompt: null, offers: [] });
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [stopped] })));
    const resume = {
      kind: "continue",
      request: stopped,
      params: {},
      shownAttempt: 0,
    } satisfies Submission;
    yield* w.accept(resume);
    const asking = requestOf(13);
    w.bridge.state.hub = { ...hubOf(), requests: [asking] };
    yield* TestClock.adjust(2_000);
    expect(yield* w.phase(resume)).toEqual({ status: "recorded" });
    yield* w.accept({
      kind: "continue",
      request: asking,
      params: { choose: 1 },
      shownAttempt: 1,
    });
    expect(new Set(w.threads.sends.map(({ commandId }) => commandId)).size).toBe(2);
  }),
);

it.effect("a reload still tells the first question from an unrecorded Continue", () =>
  Effect.gen(function* () {
    const stopped = requestOf(13, { continuation: "resume", prompt: null, offers: [] });
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [stopped] })));
    const resume = {
      kind: "continue",
      request: stopped,
      params: {},
      shownAttempt: 0,
    } satisfies Submission;
    yield* w.accept(resume);
    yield* w.session.release;
    w.bridge.state.hub = { ...hubOf(), requests: [requestOf(13)] };
    const reload = yield* openWindow(w);
    yield* TestClock.adjust(2_000);
    expect(yield* reload.phase(resume)).toEqual({ status: "recorded" });
  }),
);

it.effect("a choice for a revised request waits until the hub is free", () =>
  Effect.gen(function* () {
    const revised = requestOf(13, { version: "13:2", label: "#13 r2" });
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [revised] })));
    w.threads.behavior.gate = () => ({ open: true, working: true });
    const choice = {
      kind: "continue",
      request: revised,
      params: { choose: 1 },
      shownAttempt: 0,
    } satisfies Submission;
    expect(yield* w.submit(choice)).toEqual({ status: "blocked", gate: "hub_working" });
    expect(w.store.rows.size).toBe(0);
    expect(w.threads.sends).toHaveLength(0);
  }),
);

it.effect.each([
  { kept: "First answer", isEarlierText: true },
  { kept: "Second answer", isEarlierText: false },
])(
  "an answer that is entered again says whether T3 has another text: $kept",
  ({ kept, isEarlierText }) =>
    Effect.gen(function* () {
      const item = itemOf();
      const first = answerTo(item, 0, "First answer");
      const w = yield* openWindow(worldOf());
      failSends(w);
      yield* w.accept(first);
      yield* w.session.release;
      const reload = yield* openWindow(w);
      yield* TestClock.adjust(2_000);
      expect(yield* reload.phase(first)).toEqual({ status: "unknown", canEnterAgain: true });
      w.threads.behavior.send = () => Effect.void;
      yield* reload.accept(answerTo(item, 1, "Second answer"));
      expect(yield* deliveryIn(reload, first)).toMatchObject({ text: null, isEarlierText: true });
      const text = w.threads.sends[kept === "First answer" ? 0 : 1]?.text ?? "";
      w.threads.behavior.find = () => ({ status: "found", text, run: null });
      yield* TestClock.adjust(2_000);
      expect(yield* deliveryIn(reload, first)).toMatchObject({ text, isEarlierText });
    }),
);

it.effect("two windows with different previews of one task send at most one cleanup", () =>
  Effect.gen(function* () {
    const { world, row, submission } = cleanupWorld();
    const slow = yield* openWindow(world);
    const fast = yield* openWindow(world);
    yield* slow.session.refreshGroups;
    yield* fast.session.refreshGroups;
    const held = yield* holdInstruction(world.bridge);
    const first = yield* slow
      .submit(submission)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitMilestone(held.entered, first);
    const preview = previewOf(row, "c".repeat(64));
    world.bridge.previews.set(row.taskId, preview);
    yield* fast.accept({ ...submission, preview });
    world.bridge.previews.set(row.taskId, submission.preview);
    held.release();
    expect(yield* Fiber.join(first)).toEqual({ status: "already" });
    expect(world.threads.sends).toHaveLength(1);
  }),
);

it.effect("checking a cleanup again works after the bridge has restarted", () =>
  Effect.gen(function* () {
    const { world, group, submission } = cleanupWorld();
    const w = yield* openWindow(world);
    yield* w.session.refreshGroups;
    failSends(w);
    yield* w.accept(submission);
    w.bridge.state.groups = {
      ...w.bridge.state.groups,
      groups: [{ ...group, repositoryId: "handle-of-the-next-start" }],
    };
    w.threads.behavior.send = () => Effect.void;
    expect(yield* checkAgain(w, submission)).toEqual({ status: "sent" });
    const last = w.bridge.actions.findLast(({ action }) => action === "settle.prepare");
    expect(last).toMatchObject({ target: { repositoryId: "handle-of-the-next-start" } });
    expect(w.threads.sends).toEqual([w.threads.sends[0], w.threads.sends[0]]);
  }),
);

it.effect("a message that is found after the page stopped looking is followed again", () =>
  Effect.gen(function* () {
    const answer = answerTo(itemOf());
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(answer);
    yield* TestClock.adjust("31 minutes");
    const endedAt = yield* Clock.currentTimeMillis;
    w.threads.behavior.find = () => ({
      status: "found",
      text: "Message",
      run: { state: "ended", endedAt },
    });
    yield* checkAgain(w, answer);
    yield* TestClock.adjust(16_000);
    expect(yield* w.phase(answer)).toEqual({ status: "not_recorded", reason: "run_ended" });
  }),
);
