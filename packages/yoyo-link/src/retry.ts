import * as Schema from "effect/Schema";

import { BridgeInstruction } from "./bridge.ts";
import { BridgeConfirmation, BridgeProblem } from "./hub.ts";
import { knownOr, RecordedCount, RecordedText } from "./lenient.ts";
import { ModelRoute } from "./models.ts";

export const ADOPTION_STEPS = [
  "adopt",
  "resume",
  "cancel",
  "finalize",
  "abandon",
  "cleanup",
] as const;
export type AdoptionStep = (typeof ADOPTION_STEPS)[number];

const FactStatus = knownOr(["ok", "missing", "expired"]);

export const RetryRun = Schema.Struct({
  runId: Schema.String,
  ordinal: Schema.Int,
  status: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
});
export type RetryRun = typeof RetryRun.Type;

export const RetrySnapshot = Schema.Struct({
  snapshotId: Schema.String,
  label: RecordedText,
  /** Milliseconds since the epoch, 0 if nobody has recorded it. */
  createdAt: RecordedCount,
  /** Null for a moment that was not made from a round. */
  sourcePoint: Schema.NullOr(
    Schema.Struct({
      type: RecordedText,
      runId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
  /** Files that were not committed at that moment. */
  dirtyCount: RecordedCount,
  /** An open session was made from it, so it can't be removed. */
  inUse: Schema.Boolean,
});
export type RetrySnapshot = typeof RetrySnapshot.Type;

export const RetryCombo = Schema.Struct({
  name: Schema.String,
  routes: Schema.Array(ModelRoute),
});
export type RetryCombo = typeof RetryCombo.Type;

export const RetryCandidate = Schema.Struct({
  candidateId: Schema.String,
  /** `Option A`. */
  alias: Schema.String,
  status: knownOr(["pending", "running", "completed", "failed", "cancelled"]),
  elapsedMs: Schema.NullOr(Schema.Number),
  /** The agent's own words. In a blind session they can still name the model. */
  summary: Schema.String,
  hasWorktree: Schema.Boolean,
  /** This and the route are null until a blind session is revealed. */
  threadId: Schema.NullOr(Schema.String),
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(Schema.String),
  diff: Schema.Struct({
    state: knownOr(["ok", "none", "unavailable"]),
    files: Schema.Int,
    added: Schema.Int,
    removed: Schema.Int,
    /** Binary and unsupported files. */
    unknown: Schema.Int,
  }),
});
export type RetryCandidate = typeof RetryCandidate.Type;

export const RetryCleanup = Schema.Struct({
  state: knownOr(["not_requested", "complete", "incomplete"]),
  cleaned: Schema.Array(Schema.String),
  retained: Schema.Array(Schema.String),
});

const AdoptionState = knownOr([
  "unchanged",
  "resumable",
  "uncertain",
  "adopted",
  "ended_otherwise",
]);

export const RetrySession = Schema.Struct({
  sessionId: Schema.String,
  snapshotId: Schema.NullOr(Schema.String),
  createdAt: RecordedCount,
  mode: Schema.NullOr(knownOr(["worktree", "readonly"])),
  /** Null while the session is open. */
  outcome: Schema.NullOr(knownOr(["selected", "merged", "all_rejected", "cancelled"])),
  winnerId: Schema.NullOr(Schema.String),
  blind: Schema.Boolean,
  revealed: Schema.Boolean,
  /** Null before an adoption. */
  adoption: Schema.NullOr(
    Schema.Struct({
      state: AdoptionState,
      offers: Schema.Array(Schema.String),
      cleanup: Schema.NullOr(RetryCleanup),
    }),
  ),
  candidates: Schema.Array(RetryCandidate),
});
export type RetrySession = typeof RetrySession.Type;

export const RetryFile = Schema.Struct({
  path: Schema.String,
  change: knownOr(["added", "modified", "deleted", "type_changed"]),
  /** Null for a binary file. */
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
});
export type RetryFile = typeof RetryFile.Type;

export const BridgeRetry = Schema.Struct({
  facts: Schema.Struct({ catalog: FactStatus, runs: FactStatus }),
  runs: Schema.Array(RetryRun),
  snapshots: Schema.Array(RetrySnapshot),
  combos: Schema.Array(RetryCombo),
  sessions: Schema.Array(RetrySession),
  problems: Schema.Array(BridgeProblem),
});
export type BridgeRetry = typeof BridgeRetry.Type;

/** One page of a read with `sessionId` and `candidateId`. Its pages count files. */
export const BridgeRetryFiles = Schema.Struct({ files: Schema.Array(RetryFile) });

export const AdoptionPreview = Schema.Struct({
  kind: knownOr(ADOPTION_STEPS),
  sessionId: Schema.String,
  winnerId: Schema.NullOr(Schema.String),
  alias: Schema.NullOr(Schema.String),
  /** The candidate was changed after its result. Null if nobody can say. */
  candidateEdited: Schema.NullOr(Schema.Boolean),
  keepOthers: Schema.NullOr(Schema.Boolean),
  others: Schema.Array(Schema.Struct({ candidateId: Schema.String, alias: Schema.String })),
  files: Schema.NullOr(Schema.Int),
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  destination: Schema.Struct({
    branch: Schema.NullOr(Schema.String),
    dirtyCount: Schema.Int,
  }),
});
export type AdoptionPreview = typeof AdoptionPreview.Type;

export const BridgeAdoptionPreparation = Schema.Struct({
  confirmation: BridgeConfirmation,
  expected: Schema.String,
  preview: AdoptionPreview,
});
export type BridgeAdoptionPreparation = typeof BridgeAdoptionPreparation.Type;

/** `result` of an operation of `adopt.confirm`. */
export const AdoptionResult = Schema.Struct({
  state: AdoptionState,
  sessionId: Schema.String,
  outcome: Schema.NullOr(Schema.String),
});

/** `result` of `session.plan`. */
export const PlannedSession = Schema.Struct({
  sessionId: Schema.String,
  ...BridgeInstruction.fields,
});
export type PlannedSession = typeof PlannedSession.Type;

/** What `session.plan` returns as its text. After a reload only the session ID is left. */
export const retryInstruction = (sessionId: string): string =>
  `Run /t3-retry for existing session ${sessionId}. Dispatch its pending candidates only. Do not create another session.`;

/** Whether a message of a conversation is one that starts a retry, and no request of the user. */
export const isRetryInstruction = (text: string): boolean => {
  const [, sessionId] = /^Run \/t3-retry for existing session (\S+)\. /.exec(text) ?? [];
  return sessionId !== undefined && text.trim() === retryInstruction(sessionId);
};
