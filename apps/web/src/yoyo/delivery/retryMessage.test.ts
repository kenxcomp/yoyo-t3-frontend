import { expect, it } from "@effect/vitest";
import { retryInstruction, type RetrySession } from "@t3tools/yoyo-link/retry";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { openWindow, wireError, worldOf } from "../connection/testkit/businessSession";
import { retryFixture, threadId } from "../connection/testkit/moduleFixtures";
import type { Submission } from "./delivery";

const session = retryFixture.sessions[0]!;
const text = retryInstruction(session.sessionId);
const submission = {
  kind: "retry",
  threadId,
  sessionId: session.sessionId,
  text,
  shownAttempt: 0,
  folder: "ab7e27c504e0eb7998d2516740cca7dc307604f8f780f144a14ebcec91c7790a",
} satisfies Submission;

const statusOf = (status: RetrySession["candidates"][number]["status"], second = status) =>
  session.candidates.map((candidate, index) => ({
    ...candidate,
    status: index === 0 ? status : second,
  }));

it.effect.each([
  { phase: "closed", update: { outcome: "cancelled", candidates: statusOf("running") }, reads: 1 },
  { phase: "recorded", update: { candidates: statusOf("running") }, reads: 1 },
  { phase: "partly", update: { candidates: statusOf("running", "pending") }, reads: 2 },
  { phase: "not_recorded", update: { candidates: statusOf("pending") }, reads: 2 },
  { phase: "no_longer_listed", update: null, reads: 2 },
] as const)("YD-14 retry evidence yields $phase", ({ phase, update, reads }) =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const { journal } = w.bridge;
    const prepared = { ...session, outcome: null, candidates: statusOf("pending") };
    journal.data.retry = { ...retryFixture, sessions: [prepared] };
    yield* w.accept(submission);
    // The look right after the send still sees the prepared session.
    yield* TestClock.adjust("1 second");
    const endedAt = yield* Clock.currentTimeMillis;
    w.threads.behavior.find = () => ({ status: "found", text, run: { state: "ended", endedAt } });
    journal.data.retry = {
      ...retryFixture,
      sessions: update === null ? [] : [{ ...prepared, ...update }],
    };
    if (reads === 2) {
      yield* TestClock.adjust("10 seconds");
      expect((yield* w.phase(submission))?.status).not.toBe(phase);
    }
    yield* TestClock.adjust("20 seconds");
    expect(yield* w.phase(submission)).toMatchObject({ status: phase });
    expect(w.threads.sends).toHaveLength(1);
    if (phase === "partly" || phase === "not_recorded") {
      yield* w.accept({ ...submission, shownAttempt: 1 });
      expect(w.threads.sends).toMatchObject([
        { threadId, text },
        { threadId, text },
      ]);
      expect(new Set(w.threads.sends.map(({ commandId }) => commandId)).size).toBe(2);
    } else {
      expect((yield* w.submit({ ...submission, shownAttempt: 1 })).status).not.toBe("sent");
      expect(w.threads.sends).toHaveLength(1);
    }
  }),
);

it.effect("YD-14 a reload reuses the retry message identity when the outcome is unknown", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    w.bridge.journal.data.retry = {
      ...retryFixture,
      sessions: [{ ...session, outcome: null, candidates: statusOf("pending") }],
    };
    w.threads.behavior.send = ({ commandId }) =>
      Effect.fail(wireError(commandId, "OrchestratorDispatchError"));
    yield* w.accept(submission);
    yield* w.session.release;
    const reload = yield* openWindow(w);
    // Only a look for the message permits entering the same attempt again.
    yield* TestClock.adjust("10 seconds");
    w.threads.behavior.send = () => Effect.void;
    yield* reload.accept({ ...submission, shownAttempt: 1 });
    expect(w.threads.sends).toEqual([w.threads.sends[0], w.threads.sends[0]]);
    expect([...w.store.rows.values()]).toMatchObject([
      { attempt: 1, epoch: null, folder: submission.folder },
    ]);
  }),
);
