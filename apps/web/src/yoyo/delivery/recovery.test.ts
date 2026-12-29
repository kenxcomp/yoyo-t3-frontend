import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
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
import { attemptKey } from "./attempts";
import { deliveryKey, type Submission, submissionKey } from "./delivery";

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
    const preview = previewOf(row, "a".repeat(64));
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

const requestWith = (id: string, text: string, shownAttempt = 0): Submission => ({
  kind: "new-request",
  id,
  text,
  shownAttempt,
});

it.effect("an unclear new request stays unclear after a takeover and does not stop the next", () =>
  Effect.gen(function* () {
    const first = requestWith("first", "First request");
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(first);
    yield* w.session.release;
    const { hub } = w.bridge.state;
    w.bridge.state.hub = {
      ...hub,
      registration: { ...hub.registration, threadId: "hub-next", epoch: "0-2" },
    };
    const reload = yield* openWindow(w);
    yield* TestClock.adjust(10_000);
    yield* checkAgain(reload, first);
    expect(yield* reload.phase(first)).toEqual({ status: "unknown", canEnterAgain: false });
    w.threads.behavior.send = () => Effect.void;
    yield* reload.accept(requestWith("second", "Second request"));
    expect(w.threads.sends.at(-1)).toMatchObject({ threadId: "hub-next" });
    expect(w.threads.sends.at(-1)?.commandId).not.toBe(w.threads.sends[0]?.commandId);
  }),
);

it.effect("a new request that is entered again has arrived before its text is known", () =>
  Effect.gen(function* () {
    const first = requestWith("one", "First text");
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(first);
    yield* w.session.release;
    const reload = yield* openWindow(w);
    yield* TestClock.adjust(2_000);
    w.threads.behavior.send = () => Effect.void;
    yield* reload.accept(requestWith("one", "Second text", 1));
    expect(yield* deliveryIn(reload, first)).toMatchObject({
      phase: { status: "sent" },
      text: null,
      isEarlierText: true,
    });
    expect([...w.store.rows.values()]).toMatchObject([{ ended: "recorded" }]);
    const text = w.threads.sends[0]?.text ?? "";
    w.threads.behavior.find = () => ({ status: "found", text, run: null });
    yield* TestClock.adjust(2_000);
    expect(yield* deliveryIn(reload, first)).toMatchObject({
      phase: { status: "sent" },
      text,
      isEarlierText: true,
    });
  }),
);

it.effect.each([
  { historyComplete: true, phase: { status: "outdated", reason: "closed" } },
  { historyComplete: false, phase: { status: "no_longer_listed" } },
])(
  "an answer that left the lists is closed only if the history covers it: $historyComplete",
  ({ historyComplete, phase }) =>
    Effect.gen(function* () {
      const answer = answerTo(itemOf());
      const w = yield* openWindow(worldOf());
      yield* w.accept(answer);
      w.bridge.state.hub = { ...w.bridge.state.hub, active: null, historyComplete };
      yield* TestClock.adjust(6_000);
      expect(yield* w.phase(answer)).toEqual(phase);
      yield* w.session.release;
      const reload = yield* openWindow(w);
      expect(yield* reload.phase(answer)).toEqual(phase);
    }),
);

const beforeMidnight = (now: number) => new Date(now).setHours(23, 59, 50, 0);

it.effect("an answer from before midnight is not called closed", () =>
  Effect.gen(function* () {
    const answer = answerTo(itemOf());
    const w = yield* openWindow(worldOf());
    yield* TestClock.setTime(beforeMidnight(yield* Clock.currentTimeMillis));
    yield* w.accept(answer);
    yield* TestClock.adjust(12_000);
    w.bridge.state.hub = { ...w.bridge.state.hub, active: null };
    yield* TestClock.adjust(6_000);
    expect(yield* w.phase(answer)).toEqual({ status: "no_longer_listed" });
  }),
);

it.effect.each([
  { name: "the later one steps back", digest: "c", isEnding: true, result: "sent" },
  { name: "the later one was faster", digest: "c", isEnding: false, result: "already" },
  { name: "this is the later one", digest: "a", isEnding: true, result: "already" },
])("of two cleanups that reserve at once: $name", ({ digest, isEnding, result }) =>
  Effect.gen(function* () {
    const { world, row, submission } = cleanupWorld();
    const rival = deliveryKey.settle(submission.task, previewOf(row, digest.repeat(64)));
    const { attempts, rows } = world.store;
    const rivalKey = attemptKey("fixture-environment", rival);
    const isSeen = yield* Deferred.make<void>();
    const update: typeof attempts.update = (key, change) =>
      attempts.update(key, change).pipe(
        Effect.tap((written) =>
          Effect.sync(() => {
            if (written !== null && !rows.has(rivalKey)) rows.set(rivalKey, written);
          }),
        ),
      );
    const all = attempts.all.pipe(
      Effect.tap((read) =>
        Effect.sync(() => {
          const row = read.get(rivalKey);
          if (row === undefined) return;
          if (isEnding) rows.set(rivalKey, { ...row, ended: "not_sent" });
          Deferred.doneUnsafe(isSeen, Effect.void);
        }),
      ),
    );
    const w = yield* openWindow({
      ...world,
      store: { ...world.store, attempts: { ...attempts, all, update } },
    });
    yield* w.session.refreshGroups;
    const sending = yield* w.submit(submission).pipe(Effect.forkScoped({ startImmediately: true }));
    yield* Deferred.await(isSeen);
    yield* TestClock.adjust(1_000);
    expect(yield* Fiber.join(sending)).toEqual({ status: result });
    expect(world.threads.sends).toHaveLength(result === "sent" ? 1 : 0);
  }),
);

it.effect.each([
  { name: "First text", isEarlierText: true },
  { name: "Second text", isEarlierText: false },
])(
  "the window that sent a request again still finds its text after another window: $name",
  ({ name, isEarlierText }) =>
    Effect.gen(function* () {
      const first = requestWith("one", "First text");
      const w = yield* openWindow(worldOf());
      failSends(w);
      yield* w.accept(first);
      yield* w.session.release;
      const sender = yield* openWindow(w);
      yield* TestClock.adjust(2_000);
      w.threads.behavior.send = () => Effect.void;
      yield* sender.accept(requestWith("one", "Second text", 1));
      for (const [key, row] of w.store.rows) w.store.rows.set(key, { ...row, ended: "recorded" });
      yield* sender.session.refreshHub;
      const text = w.threads.sends[name === "First text" ? 0 : 1]?.text ?? "";
      w.threads.behavior.find = () => ({ status: "found", text, run: null });
      yield* TestClock.adjust(2_000);
      expect(yield* deliveryIn(sender, first)).toMatchObject({
        phase: { status: "sent" },
        text,
        isEarlierText,
      });
    }),
);

it.effect("a request that another window has found is never sent as a second message", () =>
  Effect.gen(function* () {
    const first = requestWith("one", "First text");
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(first);
    yield* w.session.release;
    const sender = yield* openWindow(w);
    yield* TestClock.adjust(2_000);
    yield* sender.accept(requestWith("one", "Second text", 1));
    yield* TestClock.adjust(2_000);
    for (const [key, row] of w.store.rows) w.store.rows.set(key, { ...row, ended: "recorded" });
    // A click from a page that was drawn before, and one after the next read.
    expect(yield* sender.submit(requestWith("one", "Second text", 1))).toEqual({
      status: "already",
    });
    yield* sender.session.refreshHub;
    expect(yield* sender.phase(first)).toEqual({ status: "sent" });
    expect(yield* sender.submit(requestWith("one", "Second text", 1))).toEqual({
      status: "already",
    });
    expect(new Set(w.threads.sends.map(({ commandId }) => commandId)).size).toBe(1);
  }),
);

it.effect.each([
  { name: "First text", isEarlierText: true },
  { name: "Second text", isEarlierText: false },
])("the kept text is found even after the page stopped looking: $name", ({ name, isEarlierText }) =>
  Effect.gen(function* () {
    const first = requestWith("one", "First text");
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(first);
    yield* w.session.release;
    const sender = yield* openWindow(w);
    yield* TestClock.adjust(2_000);
    yield* sender.accept(requestWith("one", "Second text", 1));
    yield* TestClock.adjust("31 minutes");
    const text = w.threads.sends[name === "First text" ? 0 : 1]?.text ?? "";
    w.threads.behavior.find = () => ({ status: "found", text, run: null });
    for (const [key, row] of w.store.rows) w.store.rows.set(key, { ...row, ended: "recorded" });
    yield* sender.session.refreshHub;
    yield* TestClock.adjust(2_000);
    expect(yield* deliveryIn(sender, first)).toMatchObject({
      phase: { status: "sent" },
      text,
      isEarlierText,
    });
  }),
);

it.effect("an answer or a cleanup that another window has recorded is not sent again", () =>
  Effect.gen(function* () {
    const { world, submission } = cleanupWorld();
    const w = yield* openWindow(world);
    yield* w.session.refreshGroups;
    for (const sent of [answerTo(itemOf()), submission] satisfies ReadonlyArray<Submission>) {
      yield* w.accept(sent);
      for (const [key, row] of w.store.rows) w.store.rows.set(key, { ...row, ended: "recorded" });
      const stale = yield* openWindow(w);
      yield* stale.session.refreshGroups;
      expect(yield* stale.submit({ ...sent, shownAttempt: 1 })).toEqual({ status: "already" });
    }
    expect(w.threads.sends).toHaveLength(2);
  }),
);

it.effect("the text of a request is open again after another window has sent it later", () =>
  Effect.gen(function* () {
    const first = requestWith("one", "First text");
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(first);
    expect(yield* deliveryIn(w, first)).toMatchObject({ text: w.threads.sends[0]?.text });
    for (const [key, row] of w.store.rows) {
      w.store.rows.set(key, { ...row, sentAt: row.sentAt + 1, ended: "recorded" });
    }
    yield* w.session.refreshHub;
    expect(yield* deliveryIn(w, first)).toMatchObject({
      phase: { status: "sent" },
      text: null,
      isEarlierText: true,
    });
    w.threads.behavior.find = () => ({ status: "found", text: "Second text", run: null });
    yield* TestClock.adjust(2_000);
    expect(yield* deliveryIn(w, first)).toMatchObject({ text: "Second text", isEarlierText: true });
  }),
);

it.effect("a cleanup stops if another preview of the task was recorded in the meantime", () =>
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
    const preview = previewOf(row, "a".repeat(64));
    world.bridge.previews.set(row.taskId, preview);
    yield* fast.accept({ ...submission, preview });
    for (const [key, sent] of world.store.rows) {
      world.store.rows.set(key, { ...sent, ended: "recorded" });
    }
    world.bridge.previews.set(row.taskId, submission.preview);
    held.release();
    expect(yield* Fiber.join(first)).toEqual({ status: "already" });
    expect(world.threads.sends).toHaveLength(1);
    expect(yield* slow.phase({ ...submission, preview })).toEqual({ status: "recorded" });
  }),
);

it.effect("of two ends of one answer, the one that was written first is shown", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { attempts, rows } = world.store;
    let isLate = false;
    const update: typeof attempts.update = (key, change) =>
      Effect.suspend(() => {
        const row = rows.get(key);
        if (isLate && row !== undefined) rows.set(key, { ...row, ended: "recorded" });
        return attempts.update(key, change);
      });
    const w = yield* openWindow({
      ...world,
      store: { ...world.store, attempts: { ...attempts, update } },
    });
    const answer = answerTo(itemOf());
    yield* w.accept(answer);
    isLate = true;
    w.bridge.state.hub = { ...w.bridge.state.hub, active: itemOf(12, 2) };
    yield* w.session.refreshHub;
    expect(yield* w.phase(answer)).toEqual({ status: "recorded" });
  }),
);

it.effect("an answer that is recorded stays recorded, whatever another window has written", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { attempts, rows } = world.store;
    let isLate = false;
    const update: typeof attempts.update = (key, change) =>
      Effect.suspend(() => {
        const row = rows.get(key);
        if (isLate && row !== undefined) rows.set(key, { ...row, ended: "not_recorded" });
        return attempts.update(key, change);
      });
    const w = yield* openWindow({
      ...world,
      store: { ...world.store, attempts: { ...attempts, update } },
    });
    const question = itemOf();
    const answer = answerTo(question);
    yield* w.accept(answer);
    isLate = true;
    w.bridge.state.hub = { ...w.bridge.state.hub, active: null, claimed: [question] };
    yield* w.session.refreshHub;
    expect(yield* w.phase(answer)).toEqual({ status: "recorded" });
    expect([...rows.values()]).toMatchObject([{ ended: "recorded" }]);
  }),
);

it.effect("a request that another window has recorded meanwhile is shown with its text", () =>
  Effect.gen(function* () {
    const first = requestWith("one", "First text");
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(first);
    yield* w.session.release;
    const reload = yield* openWindow(w);
    yield* TestClock.adjust(2_000);
    for (const [key, row] of w.store.rows) w.store.rows.set(key, { ...row, ended: "recorded" });
    expect(yield* reload.submit(requestWith("one", "Second text", 1))).toEqual({
      status: "already",
    });
    const text = w.threads.sends[0]?.text ?? "";
    w.threads.behavior.find = () => ({ status: "found", text, run: null });
    yield* TestClock.adjust(2_000);
    expect(yield* deliveryIn(reload, first)).toMatchObject({ phase: { status: "sent" }, text });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect.each([
  { name: "a choice", clicked: {}, now: {} },
  {
    name: "Continue",
    clicked: { continuation: "resume", prompt: null, offers: [] },
    now: { continuation: "choose" },
  },
] as const)("a state that this page does not know proves no record of $name", (given) =>
  Effect.gen(function* () {
    const asking = requestOf(13, given.clicked);
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [asking] })));
    const choice = {
      kind: "continue",
      request: asking,
      params: given.name === "Continue" ? {} : { choose: 1 },
      shownAttempt: 0,
    } satisfies Submission;
    yield* w.accept(choice);
    w.bridge.state.hub = {
      ...hubOf(),
      requests: [{ ...asking, ...given.now, state: "unknown" }],
    };
    yield* TestClock.adjust(4_000);
    expect(yield* w.phase(choice)).toMatchObject({ status: "waiting" });
  }),
);

it.effect("an answer from an outdated page gives way to the one that the hub passed on", () =>
  Effect.gen(function* () {
    const question = itemOf();
    const w = yield* openWindow(worldOf());
    w.bridge.state.hub = {
      ...w.bridge.state.hub,
      active: { ...question, pendingReply: { replyId: "from-the-chat" } },
    };
    expect(yield* w.submit(answerTo(question))).toEqual({ status: "already" });
    expect(w.threads.sends).toHaveLength(0);
    expect(w.store.rows.size).toBe(0);
  }),
);

it.effect("a refused preparation of an answer brings the page up to date", () =>
  Effect.gen(function* () {
    const strict = itemOf(12, 1, { strict: true });
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), active: strict })));
    const revised = itemOf(12, 2, { strict: true });
    w.bridge.state.hub = { ...w.bridge.state.hub, active: revised };
    const result = yield* w.session.deliveries.prepareAnswer(strict, { option: 1 });
    expect(result).toMatchObject({ status: "refused", reason: "state_changed" });
    expect(yield* SubscriptionRef.get(w.session.state)).toMatchObject({
      view: { hub: { data: { active: { version: "12:2" } } } },
    });
  }),
);

it.effect("a check that ends after a later send of another window claims no text", () =>
  Effect.gen(function* () {
    const first = requestWith("one", "First text");
    const world = worldOf();
    const w = yield* openWindow(world);
    failSends(w);
    yield* w.accept(first);
    const isHeld = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    world.threads.behavior.send = () =>
      Deferred.succeed(isHeld, undefined).pipe(Effect.andThen(Deferred.await(release)));
    const checking = yield* checkAgain(w, first).pipe(
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* awaitMilestone(isHeld, checking);
    for (const [key, row] of w.store.rows) {
      w.store.rows.set(key, { ...row, sentAt: row.sentAt + 1, ended: "recorded" });
    }
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(checking);
    expect(yield* deliveryIn(w, first)).toMatchObject({
      phase: { status: "sent" },
      text: null,
      isEarlierText: true,
    });
    world.threads.behavior.find = () => ({ status: "found", text: "Second text", run: null });
    yield* TestClock.adjust(2_000);
    expect(yield* deliveryIn(w, first)).toMatchObject({ text: "Second text", isEarlierText: true });
  }),
);

it.effect("a form from before a later send can't send the attempt again", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    failSends(w);
    yield* w.accept(requestWith("one", "First text"));
    yield* w.session.release;
    const reload = yield* openWindow(w);
    yield* TestClock.adjust(2_000);
    for (const [key, row] of w.store.rows) {
      w.store.rows.set(key, { ...row, sentAt: row.sentAt + 1 });
    }
    expect(yield* reload.submit(requestWith("one", "Second text", 1))).toEqual({
      status: "already",
    });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("a refusal here does not end what another window has sent since then", () =>
  Effect.gen(function* () {
    const { world, row, submission } = cleanupWorld();
    const w = yield* openWindow(world);
    yield* w.session.refreshGroups;
    world.threads.behavior.send = ({ commandId }) =>
      Effect.fail(wireError(commandId, "OrchestratorThreadAboveModeLimitError"));
    yield* w.accept(submission);
    expect(yield* w.phase(submission)).toMatchObject({ status: "refused_now" });
    for (const [key, sent] of world.store.rows) {
      world.store.rows.set(key, { ...sent, sentAt: sent.sentAt + 1 });
    }
    world.threads.behavior.send = () => Effect.void;
    const preview = previewOf(row, "a".repeat(64));
    world.bridge.previews.set(row.taskId, preview);
    expect(yield* w.submit({ ...submission, preview })).toEqual({ status: "already" });
    expect(world.threads.sends).toHaveLength(1);
    expect([...world.store.rows.values()]).toMatchObject([{ ended: null }]);
  }),
);

it.effect("a stored refusal of an earlier send leaves the later one open", () =>
  Effect.gen(function* () {
    const answer = answerTo(itemOf());
    const w = yield* openWindow(worldOf());
    const { rows } = w.store;
    w.threads.behavior.send = ({ commandId }) =>
      Effect.sync(() => {
        for (const [key, row] of rows) rows.set(key, { ...row, sentAt: row.sentAt + 1 });
      }).pipe(
        Effect.andThen(
          Effect.fail(wireError(commandId, "OrchestratorCommandPreviouslyRejectedError")),
        ),
      );
    yield* w.accept(answer);
    expect(yield* w.phase(answer)).toMatchObject({ status: "unknown" });
    expect([...rows.values()]).toMatchObject([{ ended: null }]);
    w.threads.behavior.find = () => ({ status: "found", text: "Answer", run: null });
    yield* w.session.refreshHub;
    yield* TestClock.adjust(2_000);
    expect(yield* w.phase(answer)).toMatchObject({ status: "waiting" });
  }),
);

it.effect.each([
  { name: "the same attempt", more: 0 },
  { name: "the next attempt", more: 1 },
])("an end here gives way to the record of a later send: $name", ({ more }) =>
  Effect.gen(function* () {
    const world = worldOf();
    const { attempts, rows } = world.store;
    let isLate = false;
    const update: typeof attempts.update = (key, change) =>
      Effect.suspend(() => {
        const row = rows.get(key);
        if (isLate && row !== undefined) {
          rows.set(key, {
            ...row,
            attempt: row.attempt + more,
            sentAt: row.sentAt + 1,
            ended: "recorded",
          });
        }
        return attempts.update(key, change);
      });
    const w = yield* openWindow({
      ...world,
      store: { ...world.store, attempts: { ...attempts, update } },
    });
    const answer = answerTo(itemOf());
    yield* w.accept(answer);
    isLate = true;
    w.bridge.state.hub = { ...w.bridge.state.hub, active: itemOf(12, 2) };
    yield* w.session.refreshHub;
    expect(yield* deliveryIn(w, answer)).toMatchObject({
      phase: { status: "recorded" },
      attempt: 1 + more,
      text: null,
    });
  }),
);

it.effect("a task whose cleanup is recorded takes no cleanup with another preview", () =>
  Effect.gen(function* () {
    const { world, row, submission } = cleanupWorld();
    const w = yield* openWindow(world);
    yield* w.session.refreshGroups;
    yield* w.accept(submission);
    for (const [key, sent] of world.store.rows) {
      world.store.rows.set(key, { ...sent, ended: "recorded" });
    }
    const stale = yield* openWindow(world);
    const preview = previewOf(row, "a".repeat(64));
    world.bridge.previews.set(row.taskId, preview);
    const asked = world.bridge.actions.length;
    expect(yield* stale.submit({ ...submission, preview })).toEqual({ status: "already" });
    expect(world.bridge.actions).toHaveLength(asked);
    expect(world.threads.sends).toHaveLength(1);
    expect(yield* stale.phase(submission)).toEqual({ status: "recorded" });
  }),
);

it.effect("a choice that is recorded is not sent again for the same question", () =>
  Effect.gen(function* () {
    const asking = requestOf(13);
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [asking] })));
    const choice = {
      kind: "continue",
      request: asking,
      params: { choose: 1 },
      shownAttempt: 0,
    } satisfies Submission;
    yield* w.accept(choice);
    for (const [key, row] of w.store.rows) w.store.rows.set(key, { ...row, ended: "recorded" });
    const stale = yield* openWindow(w);
    expect(yield* stale.submit({ ...choice, params: { choose: 2 }, shownAttempt: 1 })).toEqual({
      status: "already",
    });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("a next step that this page does not know ends nothing and takes no choice", () =>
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
    const endedAt = yield* Clock.currentTimeMillis;
    w.threads.behavior.find = () => ({
      status: "found",
      text: "Continue",
      run: { state: "ended", endedAt },
    });
    w.bridge.state.hub = {
      ...hubOf(),
      requests: [{ ...stopped, continuation: "unknown" }],
    };
    yield* TestClock.adjust(60_000);
    expect(yield* w.phase(resume)).toMatchObject({ status: "waiting" });
    const later = { ...requestOf(14), state: "unknown" } as const;
    w.bridge.state.hub = { ...hubOf(), requests: [later] };
    const choice = {
      kind: "continue",
      request: later,
      params: { choose: 1 },
      shownAttempt: 0,
    } satisfies Submission;
    expect(yield* w.submit(choice)).toMatchObject({ status: "refused", reason: "state_changed" });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("a reason of a task that this page does not know does not end its cleanup", () =>
  Effect.gen(function* () {
    const { world, group, row, submission } = cleanupWorld();
    const w = yield* openWindow(world);
    yield* w.session.refreshGroups;
    yield* w.accept(submission);
    const endedAt = yield* Clock.currentTimeMillis;
    w.threads.behavior.find = () => ({
      status: "found",
      text: "Cleanup",
      run: { state: "ended", endedAt },
    });
    const later = { ...row, reason: { code: "cleanup_delegated", text: "Later" } };
    w.bridge.state.groups = {
      ...w.bridge.state.groups,
      groups: [{ ...group, tasks: [later] }],
    };
    yield* TestClock.adjust("5 minutes");
    expect((yield* w.phase(submission))?.status).not.toBe("not_recorded");
  }),
);

it.effect.each(["choose", undefined] as const)(
  "YD-13 takes over the later window's continuation (%s)",
  (continuation) =>
    Effect.gen(function* () {
      const stopped = requestOf(13, { continuation: "resume", prompt: null, offers: [] });
      const world = worldOf(fakeBusinessBridge({ ...hubOf(), requests: [stopped] }));
      const first = yield* openWindow(world);
      const later = yield* openWindow(world);
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      world.threads.behavior.send = ({ commandId }) =>
        Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(
            Effect.fail(wireError(commandId, "OrchestratorCommandPreviouslyRejectedError")),
          ),
        );
      const resume = {
        kind: "continue",
        request: stopped,
        params: {},
        shownAttempt: 0,
      } satisfies Submission;
      const sending = yield* first
        .submit(resume)
        .pipe(Effect.forkScoped({ startImmediately: true }));
      yield* awaitMilestone(entered, sending);
      const key = [...world.store.rows.keys()][0]!;
      yield* TestClock.adjust(1);
      const now = yield* Clock.currentTimeMillis;
      yield* later.store.attempts.update(key, (row) => {
        if (!row) throw new Error("Expected the first window to reserve an attempt");
        const { continuation: _old, ...rest } = row;
        return {
          ...rest,
          attempt: 2,
          sentAt: now,
          ended: "recorded",
          ...(continuation === undefined ? {} : { continuation }),
        };
      });
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(sending)).toEqual({ status: "sent" });
      const taken = yield* deliveryIn(first, resume);
      expect(taken).toMatchObject({ attempt: 2, phase: { status: "recorded" } });
      expect(taken?.continuation).toBe(continuation);
      const laterQuestion = requestOf(13);
      world.bridge.state.hub = { ...hubOf(), requests: [laterQuestion] };
      yield* first.session.refreshHub;
      expect(
        yield* first.submit({
          kind: "continue",
          request: laterQuestion,
          params: { choose: 1 },
          shownAttempt: 2,
        }),
      ).toEqual({ status: "already" });
      expect(world.threads.sends).toHaveLength(1);
    }),
);
