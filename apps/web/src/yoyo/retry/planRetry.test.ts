import { expect, it, vi } from "@effect/vitest";
import { verifyPayload } from "@t3tools/yoyo-link/pairing";
import { retryInstruction } from "@t3tools/yoyo-link/retry";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type { ListedCheckout } from "../connection/testkit/businessBridge";
import type { ClosedGate } from "../delivery/threads";
import { environment } from "../connection/testkit/businessPorts";
import {
  awaitWrite,
  holdResponse,
  openWindowOn,
  wireError,
  worldOf,
} from "../connection/testkit/businessSession";
import { catalog, contexts, service } from "../connection/testkit/fixtures";
import { type Harness, handshake } from "../connection/testkit/sessionHarness";
import { retryFixture, retryTarget, threadId } from "../connection/testkit/moduleFixtures";
import type { RetryWrite } from "../writes/write";
import type { RetryPlan } from "./planRetry";
import { planKey, sessionKey } from "./planRows";

const recent = contexts.threads.find((thread) => thread.threadId === threadId)!;
const home = recent.checkout;
const sibling = "/sample/sibling-worktree";
const route = { provider: "codex", model: "gpt-5.4", effort: "" };
const plan = {
  instanceId: service.instanceId,
  target: retryTarget,
  folder: home,
  seen: retryFixture,
  start: { runId: retryFixture.runs.at(-1)!.runId },
  candidates: [route],
  blind: false,
  prompt: "Improve the release notes.\n\nKeep the examples.",
} satisfies RetryPlan;

const key = planKey(environment, threadId);

const openWindow = Effect.fn("PlanRetryTest.openWindow")(function* (
  world: ReturnType<typeof worldOf>,
  prepare?: (test: Harness) => void,
) {
  const w = yield* openWindowOn(world, retryTarget, prepare);
  w.test.setFacts(
    Effect.succeed({
      catalog,
      runs: retryFixture.runs.map((run) => ({
        runId: run.runId,
        ordinal: run.ordinal,
        status: run.status,
        providerInstanceId: run.provider ?? "codex",
        model: run.model ?? "gpt-5.4",
      })),
    }),
  );
  return w;
});

it.effect(
  "YX-04 a closed conversation writes nothing and one later click plans and sends once",
  () =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      w.threads.behavior.gate = () => ({ open: false, reason: "waiting_for_user" });
      expect(yield* w.session.retryPlans.plan(plan)).toEqual({
        status: "blocked",
        gate: "waiting_for_user",
      });
      w.threads.behavior.gate = () => ({ open: true, working: false });
      w.bridge.journal.controls.result = (body, result) =>
        body.action === "session.plan"
          ? {
              ...(typeof result === "object" && result !== null ? result : {}),
              instruction: {
                kind: "compose",
                threadId,
                link: null,
                text: "Dispatch this prepared retry verbatim.",
              },
            }
          : result;
      const result = yield* w.session.retryPlans.plan(plan);
      expect(result).toMatchObject({ status: "planned", started: { status: "sent" } });
      expect(w.bridge.journal.posts).toMatchObject([
        {
          action: "session.plan",
          target: { checkoutId: retryTarget.checkoutId, threadId },
          params: {
            anchor: { type: "run", runId: plan.start.runId },
            candidates: [route],
            mode: "worktree",
            blind: false,
            prompt: plan.prompt,
            originPrompt: "",
            replacePrompt: true,
          },
        },
      ]);
      expect(w.bridge.journal.effects).toEqual(w.bridge.journal.posts);
      expect(w.threads.sends).toMatchObject([
        { threadId, text: "Dispatch this prepared retry verbatim." },
      ]);
    }),
);

it.effect("YX-04 a refused send leaves a prepared session and Start never plans again", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.threads.behavior.send = ({ commandId }) =>
      Effect.fail(wireError(commandId, "OrchestratorCommandPreviouslyRejectedError"));
    const result = yield* w.session.retryPlans.plan(plan);
    expect(result).toMatchObject({ status: "planned" });
    if (result.status !== "planned") return;
    const prepared = w.bridge.journal.data.retry.sessions.find(
      ({ sessionId }) => sessionId === result.sessionId,
    );
    expect(prepared?.outcome).toBeNull();
    expect(prepared?.candidates.every(({ status }) => status === "pending")).toBe(true);
    const row = [...w.store.rows.values()][0];
    expect(row?.ended).toBe("not_sent");
    w.threads.behavior.send = () => Effect.void;
    expect(
      yield* w.session.retryPlans.start({
        instanceId: service.instanceId,
        target: retryTarget,
        folder: home,
        sessionId: result.sessionId,
        shownAttempt: row?.attempt ?? 0,
      }),
    ).toEqual({ status: "sent" });
    expect(w.bridge.journal.posts).toHaveLength(1);
    expect(w.threads.sends.map(({ text }) => text)).toEqual(
      Array(2).fill(retryInstruction(result.sessionId)),
    );
  }),
);

it.effect("YX-04 reload finds the stored operation even while the bridge does not know it", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const first = yield* openWindow(world);
    const at = yield* Clock.currentTimeMillis;
    const operationId = "3ce59d0e-0736-4aaa-92c9-e06993a1b398";
    yield* world.plans.planRows.update(key, () => ({
      operationId,
      instanceId: service.instanceId,
      checkoutId: retryTarget.checkoutId,
      threadId,
      folder: "a".repeat(64),
      sessionId: null,
      at,
    }));
    yield* first.session.release;
    const reload = yield* openWindow(world);
    yield* reload.session.refreshTargets([retryTarget]);
    expect(yield* SubscriptionRef.get(reload.session.retryPlans.open)).toEqual(new Set([threadId]));
    expect(yield* reload.session.retryPlans.plan(plan)).toEqual({ status: "busy" });
    expect(world.bridge.journal.reads.map(({ path }) => path)).toContain(
      `/v1/operations/${operationId}`,
    );
    expect(world.bridge.journal.posts).toHaveLength(0);
    expect(world.bridge.journal.effects).toHaveLength(0);
  }),
);

it.effect("YX-04 a second window taking the row prevents replay of the first POST", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const first = yield* openWindow(world);
    yield* openWindow(world);
    const post = yield* holdResponse();
    world.bridge.journal.controls.afterPost = async (_, response) => {
      await post.reply(response);
      return new Response("Lost answer");
    };
    const inFlight = yield* first.session.retryPlans
      .plan(plan)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(post.entered, inFlight);
    yield* world.plans.planRows.update(
      key,
      (row) =>
        row && {
          ...row,
          operationId: "3ce59d0e-0736-4aaa-92c9-e06993a1b398",
        },
    );
    post.release();
    expect(yield* Fiber.join(inFlight)).toEqual({ status: "unknown" });
    expect(world.bridge.journal.posts).toHaveLength(1);
    expect(world.bridge.journal.effects).toHaveLength(1);
    expect(world.threads.sends).toHaveLength(0);
  }),
);

it.effect("YX-04 a folder move after planning stops the retry message", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.bridge.journal.controls.afterPost = (_, response) => {
      w.test.setContexts({
        ...contexts,
        threads: contexts.threads.map((thread) =>
          thread.threadId === threadId
            ? { ...thread, checkout: "/sample/a-different-worktree" }
            : thread,
        ),
      });
      return response;
    };
    expect(yield* w.session.retryPlans.plan(plan)).toMatchObject({
      status: "planned",
      started: { status: "moved" },
    });
    expect(w.bridge.journal.effects).toHaveLength(1);
    expect(w.threads.sends).toHaveLength(0);
  }),
);

const snapshot = retryFixture.snapshots[0]!;
const session = retryFixture.sessions[0]!;
const rename = {
  action: "snapshot.rename",
  params: { snapshotId: snapshot.snapshotId, label: "Keep this moment" },
} as const;
const cancel = {
  action: "session.close",
  params: { sessionId: session.sessionId, outcome: "cancelled", winnerId: null },
} as const;
const combo = { action: "combo.save", params: { name: "Team models", routes: [route] } } as const;
const save = {
  action: "snapshot.create",
  params: { anchor: { type: "run", runId: plan.start.runId }, label: "Old round" },
} as const;

type RetryData = RetryPlan["seen"];
type Change = Omit<RetryWrite["change"], "seen">;
const write = (change: Change, seen: RetryData): RetryWrite => ({
  module: "retry",
  target: retryTarget,
  instanceId: service.instanceId,
  change: { ...change, seen } as RetryWrite["change"],
});

const driftCases: ReadonlyArray<{
  name: string;
  change: Change;
  alter: (data: RetryData) => RetryData;
}> = [
  {
    name: "moment label",
    change: rename,
    alter: (data) => ({ ...data, snapshots: [{ ...snapshot, label: "Changed elsewhere" }] }),
  },
  {
    name: "combination",
    change: combo,
    alter: (data) => ({ ...data, combos: [{ name: "Team models", routes: [route] }] }),
  },
  {
    name: "session candidate",
    change: cancel,
    alter: (data) => ({
      ...data,
      sessions: [
        {
          ...session,
          candidates: session.candidates.map((candidate) => ({ ...candidate, status: "running" })),
        },
      ],
    }),
  },
  {
    name: "newest round",
    change: save,
    alter: (data) => ({
      ...data,
      runs: [...data.runs, { ...data.runs.at(-1)!, runId: "new-round", ordinal: 100 }],
    }),
  },
];

it.effect.each(driftCases)("YX-08 rejects a changed $name before sending", ({ change, alter }) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const { journal } = w.bridge;
    journal.data.retry = alter(retryFixture);
    journal.revisions.retry = "retry-later";
    expect(yield* w.session.writes.write(write(change, retryFixture))).toEqual({
      status: "changed",
    });
    expect(yield* w.session.writes.write(write(rename, journal.data.retry))).toMatchObject({
      status: "done",
    });
    expect(journal.posts.map(({ action }) => action)).toEqual(["snapshot.rename"]);
    expect(journal.effects).toEqual(journal.posts);
  }),
);

it.effect.each([rename, cancel])(
  "YX-08 unrelated candidate progress still permits $action",
  (change) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      const { journal } = w.bridge;
      const other = { ...session, sessionId: "other-session" };
      const seen = { ...retryFixture, sessions: [session, other] };
      journal.data.retry = {
        ...seen,
        sessions: [
          session,
          {
            ...other,
            candidates: other.candidates.map((candidate) => ({ ...candidate, status: "running" })),
          },
        ],
      };
      journal.revisions.retry = "retry-later";
      expect(yield* w.session.writes.write(write(change, seen))).toMatchObject({ status: "done" });
      expect(journal.posts).toMatchObject([{ action: change.action, expected: "retry-later" }]);
      expect(journal.effects).toEqual(journal.posts);
    }),
);

it.effect("YX-08 the twenty-first combination is refused", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const { journal } = w.bridge;
    const seen = {
      ...retryFixture,
      combos: Array.from({ length: 20 }, (_, i) => ({ name: `Team ${i}`, routes: [route] })),
    };
    journal.data.retry = seen;
    const result = yield* w.session.writes.write(write(combo, seen));
    expect(result.status).not.toBe("done");
    expect(yield* w.session.writes.write(write(rename, seen))).toMatchObject({ status: "done" });
    expect(journal.effects.map(({ action }) => action)).toEqual(["snapshot.rename"]);
  }),
);

it.effect("YX-04 a failed plan reservation does not reach the bridge", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.plans.faults.write = true;
    expect(yield* w.session.retryPlans.plan(plan)).toEqual({ status: "not_recordable" });
    w.plans.faults.write = false;
    expect(yield* w.session.retryPlans.plan(plan)).toMatchObject({ status: "planned" });
    yield* TestClock.adjust(0);
    expect(w.bridge.journal.posts).toHaveLength(1);
    expect(w.bridge.journal.effects).toHaveLength(1);
  }),
);

type Window = Effect.Success<ReturnType<typeof openWindow>>;

/** The session is made, but its message finds a closed conversation and leaves no attempt. */
/** The plan of a page that has read the retries as they are now. */
const planNow = (w: Window): RetryPlan => ({ ...plan, seen: w.bridge.journal.data.retry });

const planBlocked = Effect.fn("PlanRetryTest.planBlocked")(function* (w: Window) {
  const { controls } = w.bridge.journal;
  const { afterPost } = controls;
  controls.afterPost = (_, response) => {
    w.threads.behavior.gate = () => ({ open: false, reason: "waiting_for_user" });
    return response;
  };
  const result = yield* w.session.retryPlans.plan(planNow(w));
  controls.afterPost = afterPost;
  w.threads.behavior.gate = () => ({ open: true, working: false });
  expect(result).toMatchObject({ status: "planned", started: { status: "blocked" } });
  if (result.status !== "planned") throw new Error("Expected a planned session");
  expect(w.store.rows.size).toBe(0);
  return result.sessionId;
});

const start = (w: Window, sessionId: string, folder: string = home) =>
  w.session.retryPlans.start({
    instanceId: service.instanceId,
    target: retryTarget,
    folder,
    sessionId,
    shownAttempt: 0,
  });

const movedTo = (checkout: string) => ({
  ...contexts,
  threads: contexts.threads.map((thread) =>
    thread.threadId === threadId ? { ...thread, checkout } : thread,
  ),
});
const moveTo = (w: Window, checkout: string) => w.test.setContexts(movedTo(checkout));
/** The page shows the conversation in this checkout. */
const showIn = Effect.fn("PlanRetryTest.showIn")(function* (w: Window, checkoutId: string) {
  const target = { ...retryTarget, checkoutId };
  yield* w.session.watchTargets([target]);
  yield* w.session.refreshTargets([target]);
  return target;
});

const homePlace = { checkoutId: retryTarget.checkoutId, path: home };
const siblingPlace = { checkoutId: "sibling-checkout", path: sibling };
/** The bridge lists a conversation where it was registered last. */
const worldWith = (...checkouts: ReadonlyArray<ListedCheckout>) => {
  const world = worldOf();
  world.bridge.state.checkouts = checkouts;
  return world;
};

/** Waits until this click waits for the word of the bridge about the contexts. */
const beginWaiting = Effect.fn("PlanRetryTest.beginWaiting")(function* <A>(
  click: Effect.Effect<A>,
) {
  const clock = yield* Clock.Clock;
  const waiting = yield* Deferred.make<void>();
  const { sleep } = clock;
  using _sleep = vi.spyOn(clock, "sleep").mockImplementation((duration) => {
    if (Duration.toSeconds(duration) === 10) Deferred.doneUnsafe(waiting, Effect.void);
    return sleep(duration);
  });
  const fiber = yield* click.pipe(Effect.forkScoped({ startImmediately: true }));
  yield* awaitWrite(waiting, fiber);
  return fiber;
});
/** How a click ends for which this word never comes. */
const endUnproven = Effect.fn("PlanRetryTest.endUnproven")(function* <A>(click: Effect.Effect<A>) {
  const fiber = yield* beginWaiting(click);
  yield* TestClock.adjust("10 seconds");
  return yield* Fiber.join(fiber);
});

it.effect(
  "YX-04 a later plan leaves an earlier session in the folder that it was planned for",
  () =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      const first = yield* planBlocked(w);
      expect(yield* w.session.retryPlans.plan(planNow(w))).toMatchObject({
        status: "planned",
        started: { status: "sent" },
      });
      expect(w.threads.sends).toHaveLength(1);
      moveTo(w, sibling);
      expect(yield* start(w, first)).toEqual({ status: "moved" });
      w.plans.faults.broken.add(sessionKey(environment, threadId, first));
      expect(yield* start(w, first)).toMatchObject({ status: "refused", reason: "not_recordable" });
      expect(w.threads.sends).toHaveLength(1);
      w.plans.faults.broken.clear();
      moveTo(w, home);
      expect(yield* start(w, first)).toEqual({ status: "sent" });
      expect(w.threads.sends.slice(1).map(({ text }) => text)).toEqual([retryInstruction(first)]);
      expect(w.plans.rows.size).toBe(0);
      expect(w.bridge.journal.posts).toHaveLength(2);
    }),
);

it.effect("YX-04 the open plan keeps the folder until the session has a row of its own", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const own = sessionKey(environment, threadId, "planned-1");
    w.plans.faults.broken.add(own);
    expect(yield* planBlocked(w)).toBe("planned-1");
    expect([...w.plans.rows.keys()]).toEqual([key]);
    w.plans.faults.broken.clear();
    moveTo(w, sibling);
    expect(yield* start(w, "planned-1")).toEqual({ status: "moved" });
    expect(w.threads.sends).toHaveLength(0);
    yield* w.session.refreshTargets([retryTarget]);
    yield* SubscriptionRef.changes(w.session.retryPlans.open).pipe(
      Stream.filter((open) => open.size === 0),
      Stream.runHead,
    );
    expect([...w.plans.rows.keys()]).toEqual([own]);
    expect(yield* start(w, "planned-1")).toEqual({ status: "moved" });
    expect(w.bridge.journal.posts).toHaveLength(1);
  }),
);

it.effect("YX-04 the open plan lends its folder only to the session that it has made", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const { controls } = w.bridge.journal;
    // This page has made the first session, and its row is gone. The plan of the second one is open.
    const first = yield* planBlocked(w);
    w.plans.rows.delete(sessionKey(environment, threadId, first));
    w.plans.faults.broken.add(sessionKey(environment, threadId, "planned-2"));
    expect(yield* planBlocked(w)).toBe("planned-2");
    w.plans.faults.broken.clear();
    expect([...w.plans.rows.keys()]).toEqual([key]);
    moveTo(w, sibling);
    controls.unreadableOperation = true;
    expect(yield* start(w, first)).toMatchObject({ status: "refused", reason: "no_answer" });
    expect(w.threads.sends).toHaveLength(0);
    controls.unreadableOperation = false;
    expect(yield* start(w, "planned-2")).toEqual({ status: "moved" });
    // The bridge was told of the move at the clicks before. This one is made in that folder.
    expect(yield* start(w, first, sibling)).toEqual({ status: "sent" });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("YX-04 a stored plan without an answer stays locked until a look by hand finds it", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { journal } = world.bridge;
    const first = yield* openWindow(world);
    const posted = yield* Deferred.make<void>();
    journal.controls.pending = true;
    journal.controls.afterPost = (_, response) => {
      Deferred.doneUnsafe(posted, Effect.void);
      return response;
    };
    const inFlight = yield* first.session.retryPlans
      .plan(plan)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(posted, inFlight);
    yield* first.session.release;
    const { folder, operationId } = world.plans.rows.get(key)!;
    journal.finish(operationId);
    journal.controls.unreadableOperation = true;
    const otherKey = planKey(environment, "thread-old");
    const other = { ...world.plans.rows.get(key)!, threadId: "thread-old", operationId: "other" };
    world.plans.rows.set(otherKey, other);

    const reload = yield* openWindow(world);
    const { retryPlans } = reload.session;
    expect(yield* SubscriptionRef.get(retryPlans.unanswered)).toEqual(new Set());
    yield* TestClock.adjust("5 minutes");
    const both = new Set([threadId, "thread-old"]);
    expect(yield* SubscriptionRef.get(retryPlans.unanswered)).toEqual(both);
    expect(yield* SubscriptionRef.get(retryPlans.open)).toEqual(both);
    expect(yield* retryPlans.plan(planNow(reload))).toEqual({ status: "busy" });

    journal.controls.unreadableOperation = false;
    yield* retryPlans.lookAgain(threadId);
    expect(yield* SubscriptionRef.get(retryPlans.unanswered)).toEqual(new Set(["thread-old"]));
    expect(yield* SubscriptionRef.get(retryPlans.open)).toEqual(new Set(["thread-old"]));
    // The click here has planned nothing, so the page says how the stored plan has ended.
    expect(yield* SubscriptionRef.get(retryPlans.settled)).toEqual(
      new Map([[threadId, { is: "session", sessionId: "planned-1" }]]),
    );
    expect(world.plans.rows).toEqual(
      new Map([
        [otherKey, other],
        [
          sessionKey(environment, threadId, "planned-1"),
          expect.objectContaining({ operationId, folder, sessionId: "planned-1" }),
        ],
      ]),
    );
    expect(journal.posts).toHaveLength(1);
    expect(world.threads.sends).toHaveLength(0);
  }),
);

/** The next read of the retry data ends only after `change`. */
const duringChecks = (w: Window, change: () => void) => {
  const { controls } = w.bridge.journal;
  const { afterRead } = controls;
  controls.afterRead = (request, response) => {
    if (request.path === "/v1/retry") {
      controls.afterRead = afterRead;
      change();
    }
    return response;
  };
};

it.effect("YX-04 a move while a click is checked plans nothing and sends nothing", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    duringChecks(w, () => moveTo(w, sibling));
    // The bridge still lists the conversation under the shown checkout.
    expect(yield* w.session.retryPlans.plan(plan)).toEqual({ status: "changed" });
    expect(w.bridge.journal.posts).toHaveLength(0);
    expect(w.plans.rows.size).toBe(0);
    expect(w.threads.sends).toHaveLength(0);
  }),
);

it.effect.each([
  { of: "plan", expected: { status: "changed" } },
  { of: "start of a session from elsewhere", expected: { status: "moved" } },
] as const)("YX-04 a move just before the click stops a $of", ({ of, expected }) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldWith(homePlace, siblingPlace));
    moveTo(w, sibling);
    // The page has the new folder from T3 and still the old checkout.
    const click =
      of === "plan"
        ? w.session.retryPlans.plan({ ...plan, folder: sibling })
        : start(w, session.sessionId, sibling);
    expect(yield* click).toEqual(expected);
    expect(w.bridge.journal.posts).toHaveLength(0);
    expect(w.plans.rows.size).toBe(0);
    expect(w.threads.sends).toHaveLength(0);
    expect(w.paired.socket.sent.at(-1)).toMatchObject({
      type: "contexts",
      contexts: { threads: expect.arrayContaining([{ ...recent, checkout: sibling }]) },
    });
  }),
);

const UNPLACED = { status: "unplaced" } as const;
const START_UNPLACED = { status: "refused", reason: "unplaced" } as const;
const adoption = { kind: "adopt", sessionId: session.sessionId, winnerId: "c1" } as const;
const prepared = { expected: "retry-1", confirmation: { id: "confirmation-1" } };

type Click = (
  w: Window,
  target: RetryPlan["target"],
  folder?: string,
) => Effect.Effect<{ readonly status: string }>;
const clicks: ReadonlyArray<{ of: string; click: Click; unplaced: object; at: object[] }> = [
  {
    of: "plan",
    click: (w, target, folder = sibling) =>
      w.session.retryPlans.plan({ ...planNow(w), target, folder }),
    unplaced: UNPLACED,
    at: [{ status: "changed" }, { status: "planned" }],
  },
  {
    of: "start of a session from elsewhere",
    click: (w, target) =>
      w.session.retryPlans.start({
        instanceId: service.instanceId,
        target,
        folder: sibling,
        sessionId: session.sessionId,
        shownAttempt: 0,
      }),
    unplaced: START_UNPLACED,
    at: [{ status: "moved" }, { status: "sent" }],
  },
  {
    of: "saved moment",
    click: (w, target) =>
      w.session.writes.write({ ...write(save, w.bridge.journal.data.retry), target }),
    unplaced: UNPLACED,
    at: [{ status: "changed" }, { status: "done" }],
  },
  {
    of: "preview of an adoption",
    click: (w, target) =>
      w.session.writes.prepareAdoption({
        instanceId: service.instanceId,
        target,
        params: adoption,
      }),
    unplaced: UNPLACED,
    // The fixture has no answer for a preview.
    at: [{ status: "changed" }, { status: "not_now" }],
  },
  {
    of: "confirmed adoption",
    click: (w, target) =>
      w.session.writes.write({
        ...write(save, w.bridge.journal.data.retry),
        target,
        change: { action: "adopt.confirm", params: adoption, prepared } as unknown as Extract<
          RetryWrite["change"],
          { readonly action: "adopt.confirm" }
        >,
      }),
    unplaced: UNPLACED,
    at: [{ status: "changed" }, { status: "done" }],
  },
];

it.effect.each(
  clicks.flatMap((row) =>
    ["the window of the move", "a new window"].map((where) => ({ ...row, where })),
  ),
)("YX-04 a $of in $where needs the word of the bridge", ({ click, unplaced, at, where }) =>
  Effect.gen(function* () {
    const world = worldWith(homePlace, siblingPlace);
    const gate = yield* Deferred.make<void>();
    const first = yield* openWindow(world);
    first.test.registrations.gate = gate;
    moveTo(first, sibling);
    const w =
      where === "a new window"
        ? yield* openWindow(world, (test) => {
            test.registrations.gate = gate;
            test.setContexts(movedTo(sibling));
          })
        : first;
    // T3 and the page have the new folder, and the bridge still lists the old checkout.
    const { journal } = world.bridge;
    const nothingIsSent = () => {
      expect(journal.posts).toHaveLength(0);
      expect(world.plans.rows.size).toBe(0);
      expect(world.threads.sends).toHaveLength(0);
    };
    expect(yield* endUnproven(click(w, retryTarget))).toMatchObject(unplaced);
    yield* TestClock.adjust("5 minutes");
    expect(yield* endUnproven(click(w, retryTarget))).toMatchObject(unplaced);
    nothingIsSent();

    yield* Deferred.succeed(gate, undefined);
    expect(yield* click(w, retryTarget)).toMatchObject(at[0]!);
    nothingIsSent();
    const target = { ...retryTarget, checkoutId: siblingPlace.checkoutId };
    yield* w.session.watchTargets([target]);
    yield* w.session.refreshTargets([target]);
    expect(yield* click(w, target)).toMatchObject(at[1]!);
    expect(journal.posts.length + world.threads.sends.length).toBeGreaterThan(0);
    expect(journal.posts.every((post) => post.target.checkoutId === target.checkoutId)).toBe(true);
  }),
);

it.effect("YX-04 after a move and back only a session with a stored folder needs no proof", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const planned = yield* planBlocked(w);
    w.test.registrations.gate = yield* Deferred.make<void>();
    moveTo(w, sibling);
    yield* w.session.setPageOpen(true);
    moveTo(w, home);
    expect(yield* endUnproven(w.session.retryPlans.plan(plan))).toEqual(UNPLACED);
    expect(yield* endUnproven(start(w, session.sessionId))).toMatchObject(START_UNPLACED);
    expect(w.threads.sends).toHaveLength(0);
    expect(yield* start(w, planned)).toEqual({ status: "sent" });
    expect(w.bridge.journal.posts).toHaveLength(1);
  }),
);

it.effect("YX-04 a new link to the companion starts without proof", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const gate = yield* Deferred.make<void>();
    w.test.registrations.gate = gate;
    yield* w.paired.socket.close;
    const socket = yield* w.test.socket;
    const protocol = yield* handshake(socket, w.test.signer, true);
    yield* protocol.paired;
    const { requestNonce } = yield* protocol.connect;
    yield* socket.send(yield* protocol.credential(requestNonce));
    yield* w.test.state((state) => state.status === "ready" && state.view.facts === "published");
    yield* w.session.refreshTargets([retryTarget]);
    expect(yield* endUnproven(w.session.retryPlans.plan(plan))).toEqual(UNPLACED);
    expect(w.bridge.journal.posts).toHaveLength(0);
    yield* Deferred.succeed(gate, undefined);
    expect(yield* w.session.retryPlans.plan(plan)).toMatchObject({ status: "planned" });
  }),
);

it.effect("YX-04 a conversation that the bridge has skipped is in no proven folder", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldWith(homePlace));
    w.test.registrations.missing = [threadId];
    moveTo(w, sibling);
    expect(yield* w.session.retryPlans.plan({ ...plan, folder: sibling })).toEqual(UNPLACED);
    expect(yield* start(w, session.sessionId, sibling)).toMatchObject(START_UNPLACED);
    expect(w.bridge.journal.posts).toHaveLength(0);
    expect(w.threads.sends).toHaveLength(0);
  }),
);

const topic = { checkoutId: "topic-checkout", path: "/worktrees/topic" };
const older = { checkoutId: "older-checkout", path: "/older/topic" };
const placeCases: ReadonlyArray<{
  name: string;
  folder: string;
  /** The checkout around the folder, and the one in which an older registration has it. */
  right: ListedCheckout;
  wrong: ListedCheckout;
  isProven?: false;
}> = [
  { name: "a normal folder", folder: topic.path, right: topic, wrong: siblingPlace },
  {
    name: "a link beside a worktree with its name",
    folder: "/links/current",
    right: { ...topic, path: "/links/current", name: "topic" },
    wrong: { ...older, path: "/worktrees/current" },
  },
  {
    name: "a subfolder beside a worktree with its name",
    folder: `${topic.path}/web`,
    right: topic,
    wrong: { ...older, path: "/worktrees/web" },
  },
  {
    name: "a deeper subfolder beside a worktree with the name of its parent",
    folder: `${topic.path}/packages/web`,
    right: topic,
    wrong: { ...older, path: "/worktrees/packages" },
  },
  {
    name: "one of two worktrees with equal names",
    folder: topic.path,
    right: { ...topic, branch: "new" },
    wrong: { ...older, branch: "old" },
    isProven: false,
  },
  {
    name: "one of two clones with equal names",
    folder: topic.path,
    right: { ...topic, projects: [recent.projectId] },
    wrong: { ...older, projects: ["another-project"], repositoryId: "a-second-clone" },
  },
  {
    name: "one of two clones that both have its project",
    folder: topic.path,
    right: { ...topic, projects: [recent.projectId], branch: "new" },
    wrong: {
      ...older,
      projects: [recent.projectId],
      branch: "old",
      repositoryId: "a-second-clone",
    },
    isProven: false,
  },
  {
    name: "an equal name in another repository",
    folder: topic.path,
    right: topic,
    wrong: { ...older, repositoryId: "another", repository: "Another" },
  },
];
const codeClicks = clicks.filter(({ of }) =>
  ["plan", "saved moment", "confirmed adoption"].includes(of),
);

it.effect.each(
  placeCases.flatMap((place) =>
    codeClicks.flatMap((row) =>
      ["alone", "after an older registration"].map((when) => ({ ...place, ...row, when })),
    ),
  ),
)(
  "YX-04 a $of for $name only goes to its own checkout, $when",
  ({ click, at, unplaced, folder, right, wrong, isProven, when }) =>
    Effect.gen(function* () {
      const world = worldWith(wrong, right);
      const { journal, register } = world.bridge;
      const w = yield* openWindow(world, (test) => {
        test.setContexts(movedTo(folder));
        // Another window registers an older folder before this one reads what its message has done.
        if (when === "alone") return;
        test.registrations.atBridge = (threads) => {
          register(threads);
          register([{ ...recent, checkout: wrong.path }]);
        };
      });
      const nothingIsSent = () => {
        expect(journal.posts).toHaveLength(0);
        expect(w.plans.rows.size).toBe(0);
      };
      if (when !== "alone") {
        for (const { checkoutId } of [wrong, right]) {
          expect(yield* click(w, yield* showIn(w, checkoutId), folder)).toMatchObject(unplaced);
        }
        nothingIsSent();
        w.test.registrations.atBridge = register;
      }
      const target = yield* showIn(w, right.checkoutId);
      const first = yield* click(w, target, folder);
      const last = first.status === "unplaced" ? yield* click(w, target, folder) : first;
      if (isProven === false) {
        expect(last).toMatchObject(unplaced);
        nothingIsSent();
        return;
      }
      expect(last).toMatchObject(at[1]!);
      expect(journal.posts).toMatchObject([{ target: { checkoutId: right.checkoutId } }]);
    }),
);

it.effect.each(codeClicks)("YX-04 a $of does not follow a branch to another worktree", (row) =>
  Effect.gen(function* () {
    const world = worldWith({ ...older, branch: "main" }, { ...topic, branch: "feature" });
    const w = yield* openWindow(world, (test) => test.setContexts(movedTo(topic.path)));
    world.bridge.state.checkouts = [{ ...older, branch: "feature" }, topic];
    world.bridge.register([{ ...recent, checkout: older.path }]);
    const target = yield* showIn(w, older.checkoutId);
    expect(yield* row.click(w, target, topic.path)).toMatchObject(row.unplaced);
    expect(world.bridge.journal.posts).toHaveLength(0);
    expect(w.plans.rows.size).toBe(0);
  }),
);

const siblingTarget = { ...retryTarget, checkoutId: siblingPlace.checkoutId };
/** T3, the bridge and the page have the conversation in the sibling worktree. */
const openSibling = Effect.fn("PlanRetryTest.openSibling")(function* (
  ...others: ReadonlyArray<ListedCheckout>
) {
  const w = yield* openWindow(worldWith(...others, siblingPlace), (test) =>
    test.setContexts(movedTo(sibling)),
  );
  yield* w.session.watchTargets([siblingTarget]);
  yield* w.session.refreshTargets([siblingTarget]);
  return w;
});

it.effect.each(
  codeClicks.flatMap((row) =>
    ["nothing", "a move", row.of === "plan" ? "a move while the row is renewed" : "work"].map(
      (since) => ({ ...row, since }),
    ),
  ),
)("YX-04 a lost $of is only repeated where it still fits, after $since", ({ click, at, since }) =>
  Effect.gen(function* () {
    const w = yield* openSibling(homePlace);
    const { journal } = w.bridge;
    journal.controls.beforePost = () => {
      journal.controls.beforePost = () => {};
      if (since === "a move") moveTo(w, home);
      if (since === "a move while the row is renewed") {
        const { planRows } = w.plans;
        const { update } = planRows;
        vi.spyOn(planRows, "update").mockImplementationOnce((...step) =>
          Effect.sync(() => moveTo(w, home)).pipe(Effect.andThen(update(...step))),
        );
      }
      if (since === "work") w.threads.behavior.gate = () => ({ open: true, working: true });
      throw new TypeError("Fixture lost the HTTP answer");
    };
    const { protocol, socket } = w.paired;
    // The same instance comes back.
    yield* Effect.gen(function* () {
      yield* socket.next("contexts");
      const { request } = yield* socket.next("connect");
      const { requestNonce } = yield* verifyPayload("connect", protocol.open.signKey, request);
      yield* socket.send(yield* protocol.credential(requestNonce));
    }).pipe(Effect.forkScoped({ startImmediately: true }));
    const result = yield* click(w, siblingTarget);
    const [first] = journal.posts;
    if (since === "nothing") {
      expect(result).toMatchObject(at[1]!);
      expect(journal.posts).toEqual([first, first]);
      expect(journal.effects).toEqual([first]);
      return;
    }
    expect(result).toEqual({ status: "unknown" });
    expect(journal.posts).toEqual([first]);
    expect(journal.effects).toHaveLength(0);
    expect(journal.reads.map(({ path }) => path)).toContain(`/v1/operations/${first!.operationId}`);
    expect(yield* click(w, siblingTarget)).toEqual({ status: "busy" });
  }),
);

const adopt = (kind: string, seen: RetryData): RetryWrite => ({
  ...write(save, seen),
  change: {
    action: "adopt.confirm",
    params: { ...adoption, kind },
    prepared,
  } as unknown as RetryWrite["change"],
});
const planHere = (w: Window) => w.session.retryPlans.plan(plan);
it.effect.each<{
  of: string;
  next: "rests" | "works";
  status: string;
  click: (w: Window) => Effect.Effect<{ readonly status: string }>;
}>([
  { of: "plan", next: "rests", status: "planned", click: planHere },
  { of: "plan", next: "works", status: "working", click: planHere },
  {
    of: "saved moment",
    next: "works",
    status: "changed",
    click: (w) => w.session.writes.write(write(save, retryFixture)),
  },
  ...["adopt", "resume"].map((kind) => ({
    of: `confirmed ${kind}`,
    next: "works" as const,
    status: "changed",
    click: (w: Window) => w.session.writes.write(adopt(kind, retryFixture)),
  })),
])("YX-04 a $of waits for the word of the bridge, and the conversation $next", (row) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const gate = yield* Deferred.make<void>();
    w.test.registrations.gate = gate;
    const [old, , unknown] = contexts.threads;
    w.test.setContexts({
      ...contexts,
      threads: [{ ...old!, checkout: sibling }, recent, unknown!],
    });
    const click = yield* beginWaiting(row.click(w));
    expect(w.bridge.journal.posts).toHaveLength(0);
    if (row.next === "works") w.threads.behavior.gate = () => ({ open: true, working: true });
    yield* Deferred.succeed(gate, undefined);
    expect(yield* Fiber.join(click)).toMatchObject({ status: row.status });
    expect(w.bridge.journal.posts).toHaveLength(row.next === "works" ? 0 : 1);
    expect(w.plans.rows.size).toBe(0);
  }),
);

const waits = ["the place", "the facts", "the retry data", "the row", "the gate"] as const;
type Wait = (typeof waits)[number];
const changes: ReadonlyArray<{ does: string; change: (w: Window) => void }> = [
  { does: "moves", change: (w) => moveTo(w, sibling) },
  {
    does: "begins to work",
    change: (w) => {
      w.threads.behavior.gate = () => ({ open: true, working: true });
    },
  },
  {
    does: "works and rests again",
    change: (w) => {
      w.threads.behavior.lastRun = "another-run";
    },
  },
];
const uses: ReadonlyArray<{
  of: string;
  click: (w: Window) => Effect.Effect<{ readonly status: string }>;
  waits: ReadonlyArray<Wait>;
}> = [
  { of: "plan", click: planHere, waits },
  {
    of: "saved moment",
    click: (w) => w.session.writes.write(write(save, retryFixture)),
    waits: waits.filter((wait) => wait !== "the row"),
  },
  ...["adopt", "resume"].map((kind) => ({
    of: `confirmed ${kind}`,
    click: (w: Window) => w.session.writes.write(adopt(kind, retryFixture)),
    waits: ["the place", "the gate"] as const,
  })),
];
/** Runs `change` once, while the next check of this window waits for `wait`. */
const changeDuring = (w: Window, wait: Wait, change: () => void) => {
  let isDue = true;
  let gates = 0;
  const now = (at: Wait) => {
    if (!isDue || at !== wait) return;
    isDue = false;
    change();
  };
  const { behavior } = w.threads;
  const { gate } = behavior;
  behavior.gate = (thread) => {
    // The first look at the gate is before every wait.
    gates += 1;
    if (gates === 2) now("the gate");
    return behavior.gate === seen ? gate(thread) : behavior.gate(thread);
  };
  const seen = behavior.gate;
  const { planRows } = w.plans;
  const { update } = planRows;
  vi.spyOn(planRows, "update").mockImplementation((...step) =>
    Effect.sync(() => now("the row")).pipe(Effect.andThen(update(...step))),
  );
  w.test.respond((request) => {
    const { method, path } = request;
    if (path === "/v1/contexts") now(method === "GET" ? "the place" : "the facts");
    if (method === "GET" && path === "/v1/retry") now("the retry data");
    return w.bridge.respond(request);
  });
  return () => !isDue;
};

it.effect.each(
  uses.flatMap((use) =>
    ["first request", "repeat"].flatMap((request) =>
      use.waits.flatMap((wait) => changes.map((row) => ({ ...use, ...row, request, wait }))),
    ),
  ),
)(
  "YX-04 no $request of a $of follows if the conversation $does during the wait for $wait",
  ({ click, change, request, wait }) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldWith(homePlace, siblingPlace));
      const { posts, reads } = w.bridge.journal;
      let isChanged = () => false;
      const begin = () => {
        isChanged = changeDuring(w, wait, () => change(w));
      };
      let lost = 0;
      if (request === "first request") begin();
      else {
        // The bridge never gets the first request, and the connection stays.
        w.test.respond((call) => {
          if (call.path !== "/v1/retry/action") return w.bridge.respond(call);
          lost += 1;
          begin();
          return new Response("Lost answer");
        });
      }
      const { status } = yield* click(w);
      expect(isChanged()).toBe(true);
      expect(posts).toHaveLength(0);
      expect(w.threads.sends).toHaveLength(0);
      if (request === "first request") {
        expect(["changed", "working", "unplaced"]).toContain(status);
        expect(w.plans.rows.size).toBe(0);
        return;
      }
      expect(lost).toBe(1);
      expect(status).toBe("unknown");
      expect(reads.at(-1)!.path).toMatch(/^\/v1\/operations\//);
    }),
);

it.effect.each(
  clicks
    .filter(({ of }) => of !== "start of a session from elsewhere")
    .flatMap((row) =>
      (row.of === "preview of an adoption" ? ["first request"] : ["first request", "repeat"]).map(
        (request) => ({ ...row, request }),
      ),
    ),
)("YX-04 a $request of a $of never leaves after a move", ({ click, request }) =>
  Effect.gen(function* () {
    /** Where T3 has the conversation at each request, if it moves right after this look at T3. */
    const movingAfter = Effect.fnUntraced(function* (last: number) {
      const w = yield* openWindow(worldWith(homePlace, siblingPlace));
      let looks = 0;
      let isMoved = false;
      const begin = () =>
        w.test.onLook(() => {
          looks += 1;
          if (looks !== last) return;
          isMoved = true;
          moveTo(w, sibling);
        });
      let isLost = request === "first request";
      if (isLost) begin();
      const sentFrom: Array<string | undefined> = [];
      w.test.respond((call) => {
        if (call.path !== "/v1/retry/action") return w.bridge.respond(call);
        if (!isLost) {
          isLost = true;
          begin();
          return new Response("Lost answer");
        }
        const { threads } = w.test.contexts();
        sentFrom.push(threads.find((thread) => thread.threadId === threadId)?.checkout);
        return w.bridge.respond(call);
      });
      yield* click(w, retryTarget, home);
      return { isMoved, sentFrom };
    });
    expect(yield* movingAfter(1)).toEqual({ isMoved: true, sentFrom: [] });
    let last = 2;
    for (let isMoved = true; isMoved; last += 1) {
      const round = yield* movingAfter(last);
      expect(round.sentFrom.filter((folder) => folder !== home)).toEqual([]);
      isMoved = round.isMoved;
    }
    // It has moved after each look of the click, also after the one directly before the request.
    expect(last).toBeGreaterThan(4);
  }),
);

it.effect.each(uses)(
  "YX-04 a lost $of is repeated with its ID and body while nothing changes",
  (use) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldWith(homePlace, siblingPlace));
      let lost: string | null = null;
      w.test.respond((call) => {
        if (call.path !== "/v1/retry/action" || lost !== null) return w.bridge.respond(call);
        lost = String(call.init.body);
        return new Response("Lost answer");
      });
      expect(["planned", "done"]).toContain((yield* use.click(w)).status);
      expect(w.bridge.journal.posts).toEqual([JSON.parse(lost!)]);
    }),
);

it.effect("YX-04 a change of another conversation does not refuse a plan", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const elsewhere = { ...recent, threadId: "thread-new", checkout: "/sample/repo" };
    const old = contexts.threads.find((thread) => thread.threadId === "thread-old")!;
    const threads = [{ ...old, checkout: sibling }, recent, elsewhere];
    duringChecks(w, () => w.test.setContexts({ ...contexts, threads }));
    expect(yield* w.session.retryPlans.plan(plan)).toMatchObject({
      status: "planned",
      started: { status: "sent" },
    });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("YX-04 a second start keeps the folder of a session whose first start is refused", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const planned = yield* planBlocked(w);
    const own = sessionKey(environment, threadId, planned);
    const read = yield* holdResponse();
    w.bridge.journal.controls.afterRead = (request, response) =>
      request.path === "/v1/retry" ? read.reply(response) : response;
    const first = yield* start(w, planned).pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(read.entered, first);
    expect(yield* start(w, planned)).toEqual({ status: "already" });
    expect([...w.plans.rows.keys()]).toEqual([own]);
    w.threads.behavior.gate = () => ({ open: false, reason: "waiting_for_user" });
    read.release();
    expect(yield* Fiber.join(first)).toMatchObject({ status: "blocked" });
    expect(w.store.rows.size).toBe(0);
    expect([...w.plans.rows.keys()]).toEqual([own]);
  }),
);

it.effect("YX-04 a plan from a round needs the rounds, and one from a saved moment does not", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.test.setFacts(Effect.succeed({ catalog, runs: null }));
    expect(yield* w.session.retryPlans.plan(plan)).toEqual({ status: "facts" });
    expect(w.bridge.journal.posts).toHaveLength(0);
    expect(w.plans.rows.size).toBe(0);
    const { snapshotId } = snapshot;
    expect(yield* w.session.retryPlans.plan({ ...plan, start: { snapshotId } })).toMatchObject({
      status: "planned",
    });
    expect(w.bridge.journal.posts).toMatchObject([{ params: { snapshotId } }]);
  }),
);

it.effect.each([
  { by: "this window", record: true, end: { is: "session", sessionId: "planned-1" } },
  { by: "this window", record: false, end: { is: "no_record" } },
  { by: "a later window", record: true, end: { is: "session", sessionId: "planned-1" } },
  { by: "a later window", record: false, end: { is: "no_record" } },
] as const)(
  "YX-04 a lost plan is settled only by its own record, by $by with record $record",
  ({ by, record, end }) =>
    Effect.gen(function* () {
      const world = worldOf();
      const { journal } = world.bridge;
      const first = yield* openWindow(world);
      journal.controls.afterPost = () => new Response("Lost answer");
      // A repeat is not safe once the plan has made its session, and nobody says that it has.
      journal.controls.unreadableOperation = true;
      expect(yield* first.session.retryPlans.plan(plan)).toEqual({ status: "unknown" });
      journal.controls.unreadableOperation = false;
      const { operationId } = world.plans.rows.get(key)!;
      if (!record) journal.expire(operationId);
      const foreign = { ...session, sessionId: "a-foreign-session", outcome: null };
      const made = journal.data.retry.sessions;
      const own = record ? made : made.filter(({ sessionId }) => sessionId !== "planned-1");
      journal.data.retry = { ...journal.data.retry, sessions: [foreign, ...own] };
      yield* first.session.refreshTargets([retryTarget]);
      expect(yield* SubscriptionRef.get(first.session.retryPlans.settled)).toEqual(new Map());
      yield* TestClock.adjust("2 minutes");

      if (by === "a later window") yield* first.session.release;
      const w = by === "this window" ? first : yield* openWindow(world);
      const { retryPlans, writes } = w.session;
      if (by === "this window") yield* writes.lookAgain("retry");
      else yield* retryPlans.lookAgain(threadId);
      yield* SubscriptionRef.changes(retryPlans.settled).pipe(
        Stream.filter((ends) => ends.size > 0),
        Stream.runHead,
      );
      expect(yield* SubscriptionRef.get(retryPlans.settled)).toEqual(new Map([[threadId, end]]));
      expect(world.plans.rows.has(key)).toBe(false);

      // The next click is about another plan.
      journal.controls.unreadableOperation = true;
      expect(yield* retryPlans.plan(planNow(w))).toEqual({ status: "unknown" });
      expect(yield* SubscriptionRef.get(retryPlans.settled)).toEqual(new Map());
    }),
);

it.effect("YX-04 a later plan of another window does not say how the lost one here has ended", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { journal } = world.bridge;
    const w = yield* openWindow(world);
    journal.controls.afterPost = () => new Response("Lost answer");
    journal.controls.unreadableOperation = true;
    expect(yield* w.session.retryPlans.plan(plan)).toEqual({ status: "unknown" });
    journal.controls.unreadableOperation = false;
    yield* w.session.writes.lookAgain("retry");
    const ends = new Map([[threadId, { is: "session", sessionId: "planned-1" }]]);
    expect(yield* SubscriptionRef.get(w.session.retryPlans.settled)).toEqual(ends);

    const other = yield* openWindow(world);
    journal.controls.unreadableOperation = true;
    expect(yield* other.session.retryPlans.plan(planNow(other))).toEqual({ status: "unknown" });
    yield* other.session.release;
    journal.controls.unreadableOperation = false;
    yield* w.session.retryPlans.lookAgain(threadId);
    expect(world.plans.rows.has(key)).toBe(false);
    expect(journal.effects).toHaveLength(2);
    expect(yield* SubscriptionRef.get(w.session.retryPlans.settled)).toEqual(ends);
  }),
);

it.effect.each(["at once", "after Look again"])(
  "YX-04 a lost plan whose row another window has settled shows its own session $0",
  (when) =>
    Effect.gen(function* () {
      const world = worldOf();
      const { journal } = world.bridge;
      const first = yield* openWindow(world);
      const second = yield* openWindow(world);
      const post = yield* holdResponse();
      journal.controls.afterPost = async (_, response) => {
        await post.reply(response);
        return new Response("Lost answer");
      };
      const click = yield* first.session.retryPlans
        .plan(plan)
        .pipe(Effect.forkScoped({ startImmediately: true }));
      yield* awaitWrite(post.entered, click);
      yield* second.session.retryPlans.lookAgain(threadId);
      expect(world.plans.rows.has(key)).toBe(false);
      journal.controls.unreadableOperation = when !== "at once";
      post.release();
      expect(yield* Fiber.join(click)).toEqual({ status: "unknown" });
      if (when !== "at once") {
        journal.controls.unreadableOperation = false;
        yield* first.session.writes.lookAgain("retry");
      }
      expect(yield* SubscriptionRef.get(first.session.retryPlans.settled)).toEqual(
        new Map([[threadId, { is: "session", sessionId: "planned-1" }]]),
      );
      expect((yield* SubscriptionRef.get(first.session.writes.state)).size).toBe(0);
      expect(journal.posts).toHaveLength(1);
      expect(world.threads.sends).toHaveLength(0);
    }),
);

it.effect("YX-04 a plan that finds a third one reserved still shows the end of the second", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { controls } = world.bridge.journal;
    const other = yield* openWindow(world);
    controls.afterPost = () => new Response("Lost answer");
    controls.unreadableOperation = true;
    expect(yield* other.session.retryPlans.plan(plan)).toEqual({ status: "unknown" });
    yield* other.session.release;
    const stored = world.plans.rows.get(key)!;

    const w = yield* openWindow(world);
    const { settled, plan: click } = w.session.retryPlans;
    const facts = yield* Deferred.make<void>();
    const waiting = yield* Deferred.make<void>();
    w.test.setFacts(
      Deferred.succeed(waiting, undefined).pipe(
        Effect.andThen(Deferred.await(facts)),
        Effect.as({ catalog, runs: [] }),
      ),
    );
    const { snapshotId } = snapshot;
    const third = yield* click({ ...planNow(w), start: { snapshotId } }).pipe(
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* awaitWrite(waiting, third);
    controls.unreadableOperation = false;
    yield* TestClock.adjust("5 seconds");
    const ends = yield* SubscriptionRef.changes(settled).pipe(
      Stream.filter((noted) => noted.size > 0),
      Stream.runHead,
      Effect.timeoutOption("1 second"),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* TestClock.adjust("1 second");
    yield* Fiber.join(ends);
    world.plans.rows.set(key, { ...stored, operationId: "of-a-third-window" });
    yield* Deferred.succeed(facts, undefined);
    expect(yield* Fiber.join(third)).toEqual({ status: "busy" });
    expect(yield* SubscriptionRef.get(settled)).toEqual(
      new Map([[threadId, { is: "session", sessionId: "planned-1" }]]),
    );
  }),
);

it.effect("YX-04 a plan that waits in its checks does not repeat the one of another window", () =>
  Effect.gen(function* () {
    const world = worldOf();
    const { journal } = world.bridge;
    const first = yield* openWindow(world);
    const second = yield* openWindow(world);
    const waiting = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    first.test.setFacts(
      Deferred.succeed(waiting, undefined).pipe(
        Effect.andThen(Deferred.await(gate)),
        Effect.as({
          catalog,
          runs: [
            {
              runId: plan.start.runId,
              ordinal: 1,
              status: "completed" as const,
              providerInstanceId: "codex",
              model: "gpt-5.4",
            },
          ],
        }),
      ),
    );
    const click = yield* first.session.retryPlans
      .plan(plan)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(waiting, click);
    expect(yield* second.session.retryPlans.plan(plan)).toMatchObject({ status: "planned" });
    expect(yield* SubscriptionRef.get(second.session.retryPlans.settled)).toEqual(new Map());
    yield* Deferred.succeed(gate, undefined);
    expect(yield* Fiber.join(click)).toEqual({ status: "changed" });
    expect(journal.effects).toHaveLength(1);
    expect(world.threads.sends).toHaveLength(1);
    expect(world.plans.rows.size).toBe(0);

    expect(yield* first.session.retryPlans.plan(planNow(first))).toMatchObject({
      status: "planned",
    });
    expect(journal.effects).toHaveLength(2);
  }),
);

const closed = (reason: Exclude<ClosedGate, "hub_working">) => ({ open: false, reason }) as const;
it.effect.each([
  { kind: "adopt", gate: { open: true, working: true }, status: "changed" },
  { kind: "resume", gate: { open: true, working: true }, status: "changed" },
  { kind: "adopt", gate: closed("waiting_for_user"), status: "changed" },
  { kind: "adopt", gate: closed("thread_busy"), status: "changed" },
  { kind: "adopt", gate: closed("offline"), status: "changed" },
  { kind: "adopt", gate: closed("thread_unavailable"), status: "changed" },
  { kind: "adopt", gate: closed("queue_held"), status: "changed" },
  { kind: "cleanup", gate: { open: true, working: true }, status: "done" },
] as const)("YX-06 a confirmed $kind with the gate $gate is $status", ({ kind, gate, status }) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.threads.behavior.gate = () => gate;
    expect(yield* w.session.writes.write(adopt(kind, retryFixture))).toMatchObject({ status });
    expect(w.bridge.journal.posts).toHaveLength(status === "done" ? 1 : 0);
  }),
);

it.effect.each(["shown", "shown and not readable", "not shown"] as const)(
  "YX-04 a look that finds the session gives it to the page first ($0)",
  (page) =>
    Effect.gen(function* () {
      const world = worldOf();
      const { journal } = world.bridge;
      const first = yield* openWindow(world);
      journal.controls.pending = true;
      const posted = yield* Deferred.make<void>();
      journal.controls.afterPost = (_, response) => {
        Deferred.doneUnsafe(posted, Effect.void);
        return response;
      };
      const inFlight = yield* first.session.retryPlans
        .plan(plan)
        .pipe(Effect.forkScoped({ startImmediately: true }));
      yield* awaitWrite(posted, inFlight);
      yield* first.session.release;
      const w = yield* openWindow(world);
      const { retryPlans } = w.session;
      yield* TestClock.adjust("5 minutes");
      expect(yield* SubscriptionRef.get(retryPlans.unanswered)).toEqual(new Set([threadId]));
      if (page === "not shown") yield* w.session.watchTargets([]);
      journal.finish(world.plans.rows.get(key)!.operationId);

      const sessionsAtRelease = yield* SubscriptionRef.changes(retryPlans.open).pipe(
        Stream.filter((open) => open.size === 0),
        Stream.runHead,
        Effect.map(() => {
          const state = SubscriptionRef.getUnsafe(w.session.state);
          const read = state.status === "ready" ? state.view.targets.retry : null;
          return (read?.data?.sessions ?? []).map(({ sessionId }) => sessionId);
        }),
        Effect.forkScoped({ startImmediately: true }),
      );
      const reads = () => journal.reads.filter(({ path }) => path === "/v1/retry").length;
      const before = reads();
      if (page === "shown and not readable") {
        journal.controls.afterRead = () => new Response("Lost answer");
      }
      yield* retryPlans.lookAgain(threadId);
      const seen = yield* Fiber.join(sessionsAtRelease);
      expect(seen.includes("planned-1")).toBe(page === "shown");
      expect(reads() - before).toBe(page === "not shown" ? 0 : 1);
      expect(yield* SubscriptionRef.get(retryPlans.settled)).toEqual(
        new Map([[threadId, { is: "session", sessionId: "planned-1" }]]),
      );
    }),
);
