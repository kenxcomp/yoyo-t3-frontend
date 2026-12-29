import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { fakeBusinessBridge } from "../connection/testkit/businessBridge";
import { hubOf, itemOf, requestOf } from "../connection/testkit/businessFixtures";
import {
  answerTo,
  awaitMilestone,
  holdInstruction,
  raceWindowAcrossTakeover,
  checkAgain,
  openWindow,
  showRecord,
  wireError,
  worldOf,
} from "../connection/testkit/businessSession";
import { service } from "../connection/testkit/fixtures";
import { submissionKey, type Submission } from "./delivery";
import type { ThreadGate } from "./threads";

const item = itemOf();
const answer = answerTo(item);
const strict = itemOf(12, 1, { strict: true });
const request = requestOf();
const choice = {
  kind: "continue",
  request,
  params: { choose: 1 },
  shownAttempt: 0,
} satisfies Submission;
const show = { kind: "show", target: { item }, shownAttempt: 0 } satisfies Submission;
const sent = { status: "sent" };
const already = { status: "already" };
const waiting = { status: "waiting", passedOn: false };
const generic = "OrchestratorDispatchError";
const rejected = "OrchestratorCommandPreviouslyRejectedError";
const allowed: ThreadGate = { open: true, working: false, lastRun: null };

it.effect("YD-01 simultaneous clicks and a click during a slow instruction send once", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const { entered, release } = yield* holdInstruction(w.bridge);
    const first = yield* w.submit(answer).pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitMilestone(entered, first);
    expect(yield* Effect.all([w.submit(answer), w.submit(answer)], { concurrency: 2 })).toEqual([
      already,
      already,
    ]);
    release();
    expect(yield* Fiber.join(first)).toEqual(sent);
    expect(w.bridge.actions).toHaveLength(1);
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect(
  "YD-02 sends the exact instruction and waits for takeover proof before a new answer",
  () =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      yield* w.accept(answer);
      expect(w.threads.sends[0]).toMatchObject({
        threadId: "hub-original",
        text: "Kerrigan #12 r1 [12:1, epoch 0-1] — My answer: Keep the existing schedule",
      });
      w.bridge.state.hub = {
        ...hubOf(),
        registration: { ...hubOf().registration, threadId: "hub-next", epoch: "0-2" },
      };
      expect(yield* w.submit({ ...answer, shownAttempt: 1 })).toEqual(already);
      yield* TestClock.adjust(4_000);
      expect(yield* w.phase(answer)).toEqual({ status: "not_recorded", reason: "hub_moved" });
      yield* w.accept(answerTo(item, 1));
      expect(w.threads.sends.map(({ threadId }) => threadId)).toEqual(["hub-original", "hub-next"]);
      expect(w.threads.sends[1]?.text).toBe(w.bridge.instructions.at(-1)?.text);
    }),
);

it.effect("YD-02 a move after instruction prevents dispatch to the old hub", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.bridge.hooks.afterAction = (_, response) => {
      w.bridge.state.hub = {
        ...hubOf(),
        registration: { ...hubOf().registration, threadId: "hub-next" },
      };
      return response;
    };
    expect(yield* w.submit(answer)).toMatchObject({ status: "refused", reason: "target_moved" });
    yield* w.accept(answer);
    expect(w.threads.sends.map(({ threadId }) => threadId)).toEqual(["hub-next"]);
  }),
);

const closedGates = [
  "offline",
  "thread_unavailable",
  "waiting_for_user",
  "queue_held",
  "thread_busy",
  "hub_working",
] as const;
it.effect.each(closedGates)("YD-03 %s blocks before instruction and releases the lock", (reason) =>
  Effect.gen(function* () {
    const question = reason === "hub_working" ? itemOf(12, 2) : item;
    const w = yield* openWindow(worldOf(fakeBusinessBridge(hubOf(question))));
    w.threads.behavior.gate = () =>
      reason === "hub_working" ? { open: true, working: true } : { open: false, reason };
    expect(yield* w.submit(answerTo(question))).toEqual({ status: "blocked", gate: reason });
    expect(w.bridge.actions).toHaveLength(0);
    w.threads.behavior.gate = () => allowed;
    yield* w.accept(answerTo(question));
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("YD-03 the final gate and the retry gate both prevent sending", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.threads.behavior.gate = () =>
      w.bridge.instructions.length === 0 ? allowed : { open: false, reason: "queue_held" };
    expect(yield* w.submit(answer)).toEqual({ status: "blocked", gate: "queue_held" });
    w.threads.behavior.gate = () => allowed;
    w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, generic));
    yield* w.accept(answer);
    w.threads.behavior.gate = () => ({ open: false, reason: "waiting_for_user" });
    expect(yield* checkAgain(w, answer)).toEqual({ status: "blocked", gate: "waiting_for_user" });
    w.threads.behavior.find = () => ({ status: "found", text: "Original message", run: null });
    expect(yield* checkAgain(w, answer)).toEqual(sent);
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("YD-04 check again reuses identity and can recover through message lookup", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, generic));
    yield* w.accept(answer);
    expect(yield* w.phase(answer)).toMatchObject({ status: "unknown" });
    expect(yield* w.submit(answerTo(item, 1, "Second answer"))).toEqual(already);
    expect(yield* checkAgain(w, answer)).toEqual(sent);
    expect(w.threads.sends).toEqual([w.threads.sends[0], w.threads.sends[0]]);
    w.threads.behavior.find = (threadId, messageId) => {
      const first = w.threads.sends[0];
      return first?.threadId === threadId && first.messageId === messageId
        ? { status: "found", text: first.text, run: null }
        : { status: "missing" };
    };
    expect(yield* checkAgain(w, answer)).toEqual(sent);
    expect(yield* w.phase(answer)).toEqual(waiting);
    expect(w.threads.sends).toHaveLength(2);
  }),
);

it.effect("YD-05 waiting survives a closed page and replacement bridge", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    yield* w.accept(answer);
    expect(yield* w.phase(answer)).toEqual(waiting);
    yield* w.session.watchModule(null);
    yield* w.session.setPageOpen(false);
    const replacement = { ...service, instanceId: "bridge-next", port: 42112 };
    w.bridge.state.instanceId = replacement.instanceId;
    w.test.setService(replacement);
    yield* TestClock.adjust(2_000);
    const next = yield* w.paired.protocol.connect;
    w.bridge.state.hub = { ...hubOf(), active: null, claimed: [{ ...item, state: "claimed" }] };
    yield* w.paired.socket.send(
      yield* w.paired.protocol.credential(next.requestNonce, {
        service: replacement,
        port: replacement.port,
      }),
    );
    yield* w.test.state(
      (state) => state.status === "ready" && state.view.instanceId === replacement.instanceId,
    );
    yield* TestClock.adjust(2_000);
    expect(yield* w.phase(answer)).toEqual({ status: "recorded" });
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect.each(["claimed", "applied", "closed", "revision"] as const)(
  "YD-06 pending reply is provisional and %s determines the result",
  (outcome) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      yield* w.accept(answer);
      w.bridge.state.hub = {
        ...hubOf(),
        active: null,
        queue: [{ ...item, pendingReply: { replyId: "reply-1" } }],
      };
      yield* TestClock.adjust(2_000);
      expect(yield* w.phase(answer)).toEqual({ status: "waiting", passedOn: true });
      const today = {
        label: item.label,
        kind: "item" as const,
        reason: outcome,
        endedAt: 1_800_000_000,
        summary: item.summary,
        link: null,
      };
      w.bridge.state.hub =
        outcome === "revision"
          ? hubOf(itemOf(12, 2))
          : {
              ...hubOf(),
              active: null,
              claimed: outcome === "claimed" ? [{ ...item, state: "claimed" }] : [],
              today: outcome === "claimed" ? [] : [today],
            };
      yield* TestClock.adjust(2_000);
      expect(yield* w.phase(answer)).toEqual(
        outcome === "revision" || outcome === "closed"
          ? { status: "outdated", reason: outcome === "revision" ? "changed" : "closed" }
          : { status: "recorded" },
      );
    }),
);

it.effect.each([
  { name: "answer", submission: answer },
  { name: "request choice", submission: choice },
])("YD-07 $name requires two complete reads after the run ended", ({ submission }) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [request] })));
    yield* w.accept(submission);
    const endedAt = yield* Clock.currentTimeMillis;
    w.threads.behavior.find = () => ({
      status: "found",
      text: "Message",
      run: { state: "ended", endedAt },
    });
    w.bridge.state.hubNext = { ...hubOf(), active: null };
    w.bridge.state.failNextPage = true;
    yield* TestClock.adjust(12_000);
    expect(yield* w.phase(submission)).toEqual(waiting);
    w.bridge.state.failNextPage = false;
    yield* TestClock.adjust(2_000);
    expect(yield* w.phase(submission)).toEqual(waiting);
    yield* TestClock.adjust(2_000);
    expect(yield* w.phase(submission)).toEqual({ status: "not_recorded", reason: "run_ended" });
    yield* w.accept({ ...submission, shownAttempt: 1 });
    expect(yield* w.submit({ ...submission, shownAttempt: 1 })).toEqual(already);
    yield* showRecord(w, submission);
    expect(w.threads.sends).toHaveLength(2);
  }),
);

it.effect("YD-07 show ends without a record and can be sent again on a click", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf(fakeBusinessBridge(hubOf({ ...item, listed: false }))));
    yield* w.accept(show);
    const endedAt = yield* Clock.currentTimeMillis;
    w.threads.behavior.find = () => ({
      status: "found",
      text: "Show it",
      run: { state: "ended", endedAt },
    });
    yield* TestClock.adjust(2_000);
    expect(yield* w.phase(show)).toEqual({ status: "show_ended" });
    yield* w.accept({ ...show, shownAttempt: 1 });
    expect(w.threads.sends).toHaveLength(2);
    expect(w.threads.sends[0]?.commandId).not.toBe(w.threads.sends[1]?.commandId);
  }),
);

it.effect("YD-08 windows and reload share the attempt while dispatch is held open", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const other = yield* openWindow(w);
    const entered = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    w.threads.behavior.send = () =>
      Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume)));
    const held = yield* holdInstruction(w.bridge);
    const first = yield* w.submit(answer).pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitMilestone(held.entered, first);
    const second = yield* other
      .submit(answerTo(item, 0, "Different answer"))
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitMilestone(entered, second);
    held.release();
    expect(yield* Fiber.join(first)).toEqual(already);
    const reload = yield* openWindow(w);
    expect(yield* reload.submit(answerTo(item, 0, "Reloaded answer"))).toEqual(already);
    expect([...w.store.rows.values()]).toEqual([
      {
        attempt: 1,
        threadId: "hub-original",
        epoch: "0-1",
        commandId: w.threads.sends[0]?.commandId,
        messageId: w.threads.sends[0]?.messageId,
        sentAt: expect.any(Number),
        ended: null,
      },
    ]);
    yield* Deferred.succeed(resume, undefined);
    expect(yield* Fiber.join(second)).toEqual(sent);
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect("YD-08 a write failure sends nothing and a later click can reserve the row", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.store.faults.write = true;
    expect(yield* w.submit(answer)).toMatchObject({ status: "refused", reason: "not_recordable" });
    w.store.faults.write = false;
    yield* w.accept(answer);
    expect(w.threads.sends).toHaveLength(1);
  }),
);

it.effect.each([false, true])(
  "YD-09 strict confirmation expires (preview changed: %s)",
  (changed) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf(fakeBusinessBridge(hubOf(strict))));
      const strictAnswer = { text: "Confirm after backup" };
      const click = {
        kind: "answer",
        item: strict,
        answer: strictAnswer,
        confirmed: null,
        shownAttempt: 0,
      } satisfies Submission;
      w.threads.behavior.gate = () => ({ open: true, working: true });
      expect(yield* w.session.deliveries.prepareAnswer(strict, strictAnswer)).toEqual({
        status: "blocked",
        gate: "hub_working",
      });
      w.threads.behavior.gate = () => allowed;
      expect(yield* w.submit(click)).toMatchObject({ status: "refused", reason: "refused" });
      const prepared = yield* w.session.deliveries.prepareAnswer(strict, strictAnswer);
      expect(prepared.status).toBe("prepared");
      if (prepared.status !== "prepared") throw new Error("Expected a strict preview");
      expect(w.bridge.actions.map(({ action }) => action)).toEqual(["reply.prepare"]);
      expect(w.store.rows.size).toBe(0);
      w.bridge.expire();
      const updated = changed ? { ...strict, summary: "The release schedule changed" } : strict;
      w.bridge.state.hub = hubOf(updated);
      const result = yield* w.submit({ ...click, confirmed: prepared.preview });
      if (changed) {
        expect(result).toMatchObject({ status: "answer_changed", preview: { item: updated } });
        if (result.status !== "answer_changed") throw new Error("Expected a changed preview");
        yield* w.accept({ ...click, item: updated, confirmed: result.preview });
      } else {
        expect(result).toEqual(sent);
      }
      expect(w.threads.sends).toHaveLength(1);
    }),
);

it.effect.each([false, true])(
  "YD-10 check again resolves the stored outcome (refused: %s)",
  (storedRefusal) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, generic));
      yield* w.accept(answer);
      yield* TestClock.adjust(4_000);
      expect(yield* w.phase(answer)).toMatchObject({ status: "unknown" });
      w.threads.behavior.send = ({ commandId }) =>
        storedRefusal ? Effect.fail(wireError(commandId, rejected)) : Effect.void;
      expect(yield* checkAgain(w, answer)).toEqual(sent);
      expect(yield* w.phase(answer)).toEqual(storedRefusal ? { status: "not_sent" } : waiting);
      expect(w.threads.sends).toEqual([w.threads.sends[0], w.threads.sends[0]]);
    }),
);

it.effect(
  "YD-12 identical request prefixes prove no record and a vanished choice is unresolved",
  () =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf(fakeBusinessBridge({ ...hubOf(), requests: [request] })));
      const fresh = {
        kind: "new-request",
        id: "02fe419b-1603-4449-9dce-7b9dcec6905a",
        text: "Review the onboarding flow for mobile",
        shownAttempt: 0,
      } satisfies Submission;
      yield* w.accept(fresh);
      yield* w.accept(choice);
      w.bridge.state.hub = { ...hubOf(), requests: [requestOf(14), requestOf(15)] };
      yield* TestClock.adjust(4_000);
      expect(yield* w.phase(fresh)).toEqual(sent);
      expect(yield* w.phase(choice)).toEqual({ status: "no_longer_listed" });
      const rows = yield* SubscriptionRef.get(w.session.deliveries.state);
      expect(rows.get(submissionKey(choice))?.threadId).toBe("hub-original");
      expect(w.threads.sends).toHaveLength(2);
      expect(w.bridge.actions[0]).toMatchObject({
        action: "request.instruction",
        target: {},
        params: { text: fresh.text },
      });
      expect(w.bridge.actions[0]).not.toHaveProperty("expected");
    }),
);

it.effect.each([true, false])(
  "YD-08 takeover preserves the receiving thread (first window sends: %s)",
  (firstSendsBeforeMove) => raceWindowAcrossTakeover(firstSendsBeforeMove),
);

it.effect.each(["gate", "version", "thread", "epoch"] as const)(
  "YD-10 check again cannot dispatch after a %s change",
  (change) =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, generic));
      yield* w.accept(answer);
      if (change === "gate")
        w.threads.behavior.gate = () => ({ open: false, reason: "queue_held" });
      if (change === "version") w.bridge.state.hub = hubOf(itemOf(12, 2));
      const { hub } = w.bridge.state;
      if (change === "thread" || change === "epoch")
        w.bridge.state.hub = {
          ...hub,
          registration: {
            ...hub.registration,
            ...(change === "epoch" ? { epoch: "0-2" } : { threadId: "hub-next" }),
          },
        };
      expect(yield* checkAgain(w, answer)).toMatchObject(
        change === "gate"
          ? { status: "blocked", gate: "queue_held" }
          : { status: "refused", reason: change === "version" ? "state_changed" : "target_moved" },
      );
      yield* w.session.refreshHub;
      expect(w.threads.sends).toHaveLength(1);
    }),
);

it.effect.each([
  "OrchestratorThreadAboveModeLimitError",
  "OrchestratorRuntimeModeAboveCeilingError",
  "OrchestratorSteerBlockedByQuestionError",
])("YD-10 transient %s retains the attempt whether it persists or clears", (error) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, error));
    yield* w.accept(answer);
    expect(yield* w.phase(answer)).toEqual({ status: "refused_now", message: "Fixture refusal" });
    yield* w.accept(answerTo(item, 1));
    expect(yield* w.phase(answer)).toMatchObject({ status: "refused_now" });
    w.threads.behavior.send = () => Effect.void;
    yield* w.accept(answerTo(item, 1));
    expect(yield* w.phase(answer)).toEqual(waiting);
    expect(w.threads.sends).toEqual(Array(3).fill(w.threads.sends[0]));
  }),
);

it.effect(
  "YD-08 reload keeps attempt two without history and an epoch change needs another click",
  () =>
    Effect.gen(function* () {
      const w = yield* openWindow(worldOf());
      w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, rejected));
      yield* w.accept(answer);
      expect(yield* w.phase(answer)).toEqual({ status: "not_sent" });
      w.threads.behavior.send = ({ commandId }) => Effect.fail(wireError(commandId, generic));
      yield* w.accept(answerTo(item, 1));
      yield* w.session.release;
      w.threads.behavior.find = () => ({ status: "unreadable" });
      const reload = yield* openWindow(w);
      const read = SubscriptionRef.get(reload.session.deliveries.state);
      // The look for the message runs beside the reads of the hub.
      yield* SubscriptionRef.changes(reload.session.deliveries.state).pipe(
        Stream.filter((rows) => {
          const phase = rows.get(submissionKey(answer))?.phase;
          return phase?.status === "unknown" && phase.canEnterAgain;
        }),
        Stream.runHead,
      );
      expect((yield* read).get(submissionKey(answer))).toMatchObject({
        attempt: 2,
        text: null,
        phase: { status: "unknown", canEnterAgain: true },
      });
      expect(yield* checkAgain(reload, answer)).toEqual(already);
      yield* reload.accept(answerTo(item, 2, "Reentered answer"));
      expect(w.threads.sends[2]).toMatchObject({
        commandId: w.threads.sends[1]?.commandId,
        messageId: w.threads.sends[1]?.messageId,
      });
      const { hub } = w.bridge.state;
      w.bridge.state.hub = { ...hub, registration: { ...hub.registration, epoch: "0-2" } };
      yield* TestClock.adjust(4_000);
      expect(yield* reload.phase(answer)).toEqual({ status: "not_recorded", reason: "hub_moved" });
      expect(w.threads.sends).toHaveLength(3);
      w.threads.behavior.send = () => Effect.void;
      yield* reload.accept(answerTo(item, 2));
      expect((yield* read).get(submissionKey(answer))?.attempt).toBe(3);
      expect(w.threads.sends[3]?.commandId).not.toBe(w.threads.sends[2]?.commandId);
    }),
);
