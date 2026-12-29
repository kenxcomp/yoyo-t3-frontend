import * as Effect from "effect/Effect";

import type { Refused } from "./delivery";
import {
  type Evidence,
  isAfterRun,
  type Judgment,
  PROOF_READS,
  RUN_SETTLES_AFTER_MS,
} from "./evidence";
import { refused } from "./instructions";
import { isReadable, type ModuleAccess, type RetryRead } from "./moduleAccess";

const isPending = ({ status }: { readonly status: string }) => status === "pending";

/**
 * What the retry data of the conversation says about the message that starts a session. The agent
 * claims a candidate before it starts it, so this proves no more than that the message was read.
 */
export const judgeRetry = (
  { subject, phase, proof }: Evidence,
  { summary, startedAt }: RetryRead,
): Judgment => {
  if (summary.data === null || !isReadable(summary.status) || !("retrySession" in subject.about)) {
    return { phase, proof };
  }
  const { retrySession } = subject.about;
  const session = summary.data.sessions.find(({ sessionId }) => sessionId === retrySession);
  if (session === undefined) {
    const next = { ...proof, absent: proof.absent + 1, unrecorded: 0 };
    return {
      phase: next.absent >= PROOF_READS ? { status: "no_longer_listed" } : phase,
      proof: next,
    };
  }
  if (session.outcome !== null) return { phase: { status: "closed" }, proof };
  const pending = session.candidates.filter(isPending).length;
  if (pending === 0) return { phase: { status: "recorded" }, proof };
  const isEnded = isAfterRun(proof, startedAt, RUN_SETTLES_AFTER_MS);
  // Another number means that candidates are still being claimed.
  const seen = pending === proof.pending ? proof.unrecorded : 0;
  const next = { ...proof, absent: 0, pending, unrecorded: isEnded ? seen + 1 : 0 };
  if (next.unrecorded < PROOF_READS) return { phase, proof: next };
  return {
    phase:
      pending === session.candidates.length
        ? { status: "not_recorded", reason: "run_ended" }
        : { status: "partly" },
    proof: next,
  };
};

/**
 * A new read must still show an open session with something to start, and the conversation must
 * work in the folder of the plan. Its candidates were made for the code there.
 */
export const requireRetry = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  threadId: string,
  sessionId: string,
  folder: string | undefined,
): Effect.fn.Return<void, Refused> {
  const read = yield* modules.readRetry(threadId);
  const place = yield* modules.placeOf(threadId);
  if (place === null) return yield* Effect.fail(refused("no_answer"));
  if (place.checkoutId === null || folder === undefined || place.folder !== folder) {
    return yield* Effect.fail(refused("target_moved"));
  }
  if (read === null) return yield* Effect.fail(refused("no_answer"));
  const { target, status, data, complete } = read.summary;
  if (target.checkoutId !== place.checkoutId) return yield* Effect.fail(refused("target_moved"));
  if (data === null || !isReadable(status)) return yield* Effect.fail(refused("no_answer"));
  const session = data.sessions.find((candidate) => candidate.sessionId === sessionId);
  if (session === undefined && !complete) return yield* Effect.fail(refused("no_answer"));
  if (session === undefined || session.outcome !== null || !session.candidates.some(isPending)) {
    return yield* Effect.fail(refused("state_changed"));
  }
});
