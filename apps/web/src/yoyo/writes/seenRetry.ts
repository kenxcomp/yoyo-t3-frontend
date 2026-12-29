import type { BridgeRetry, RetrySession } from "@t3tools/yoyo-link/retry";

import type { RetryWrite } from "./write";

type RetryChange = Extract<RetryWrite["change"], { readonly seen: BridgeRetry }>;

/** The owner drops the oldest combination instead of refusing one more. */
const COMBO_LIMIT = 20;

/** Both sides are decoded by one schema, so equal values have their fields in the same order. */
const isSame = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const newestFinished = ({ runs }: BridgeRetry) =>
  runs
    .filter(({ status }) => status === "completed")
    .reduce<BridgeRetry["runs"][number] | null>(
      (newest, run) => (newest !== null && newest.ordinal > run.ordinal ? newest : run),
      null,
    );

const isNewestRound = (retry: BridgeRetry, runId: string) => newestFinished(retry)?.runId === runId;

/** What a click on a saved moment is about. Whether a session uses it is the owner's to say. */
const momentPart = (retry: BridgeRetry, snapshotId: string) => {
  const moment = retry.snapshots.find((snapshot) => snapshot.snapshotId === snapshotId);
  return moment === undefined ? null : [moment.label, moment.sourcePoint];
};

const comboPart = (retry: BridgeRetry, name: string) => [
  retry.combos.length,
  retry.combos.find((combo) => combo.name === name) ?? null,
];

const sessionPart = (session: RetrySession) => [
  session.outcome,
  session.winnerId,
  session.adoption,
  session.candidates.map(({ candidateId, status }) => [candidateId, status]),
];
const closePart = (retry: BridgeRetry, sessionId: string) => {
  const session = retry.sessions.find((candidate) => candidate.sessionId === sessionId);
  return session === undefined ? null : sessionPart(session);
};

const isSamePart = <Part>(part: (retry: BridgeRetry) => Part | null, seen: BridgeRetry) => {
  const shown = part(seen);
  return (now: BridgeRetry) => shown !== null && isSame(shown, part(now));
};

/**
 * Whether `now` still has what the user acted on. The revision covers the whole store, which a
 * running candidate changes all the time, so a newer one alone is no reason to refuse a click.
 */
export const isSeenPartUnchanged = (change: RetryChange, now: BridgeRetry): boolean => {
  const { seen } = change;
  switch (change.action) {
    case "snapshot.create":
      return isNewestRound(now, change.params.anchor.runId);
    case "snapshot.rename":
    case "snapshot.delete":
      return isSamePart((retry) => momentPart(retry, change.params.snapshotId), seen)(now);
    case "combo.save": {
      const name = change.params.name.trim();
      const isNew = now.combos.every((combo) => combo.name !== name);
      const isFull = isNew && now.combos.length >= COMBO_LIMIT;
      return !isFull && isSamePart((retry) => comboPart(retry, name), seen)(now);
    }
    case "combo.delete":
      return isSamePart((retry) => comboPart(retry, change.params.name), seen)(now);
    case "session.close":
      return isSamePart((retry) => closePart(retry, change.params.sessionId), seen)(now);
  }
};

/**
 * The same for the start of a retry: the round, or the moment. A session that the user has not seen
 * can be the one that this click is about to make, from another window.
 */
export const isSeenStartUnchanged = (
  start: { readonly runId: string } | { readonly snapshotId: string },
  seen: BridgeRetry,
  now: BridgeRetry,
): boolean => {
  const known = new Set(seen.sessions.map(({ sessionId }) => sessionId));
  if (now.sessions.some(({ sessionId }) => !known.has(sessionId))) return false;
  return "runId" in start
    ? isSamePart(
        (retry) => retry.runs.find(({ runId }) => runId === start.runId) ?? null,
        seen,
      )(now)
    : isSamePart((retry) => momentPart(retry, start.snapshotId), seen)(now);
};
