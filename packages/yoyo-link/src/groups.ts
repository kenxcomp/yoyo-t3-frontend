import * as Schema from "effect/Schema";

import { BridgeConfirmation, BridgeProblem } from "./hub.ts";
import { knownOr } from "./lenient.ts";

export const GROUP_STEPS = ["plan", "implement", "review", "deliver"] as const;

export const GroupStep = Schema.Struct({
  name: knownOr(GROUP_STEPS),
  state: knownOr(["done", "current", "open"]),
});
export type GroupStep = typeof GroupStep.Type;

export const GroupTask = Schema.Struct({
  taskId: Schema.String,
  workerThreadId: Schema.NullOr(Schema.String),
  phase: knownOr(GROUP_STEPS),
  state: knownOr(["needs_user", "waiting", "running", "done"]),
  /** `text` is a short English sentence, or the recorded reason of a hold. */
  reason: Schema.Struct({ code: Schema.String, text: Schema.String }),
  steps: Schema.Array(GroupStep),
  branch: Schema.NullOr(Schema.String),
  commit: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(Schema.String),
  pr: Schema.Struct({
    url: Schema.NullOr(Schema.String),
    state: knownOr(["published", "integrated"]),
  }),
  finished: Schema.Boolean,
  /** This alone says whether the task can be wrapped up. The bridge derives `state` separately. */
  settle: Schema.Struct({ available: Schema.Boolean, reason: Schema.NullOr(Schema.String) }),
});
export type GroupTask = typeof GroupTask.Type;

export const GroupDecision = Schema.Struct({
  decisionId: Schema.String,
  taskId: Schema.NullOr(Schema.String),
  options: Schema.Array(Schema.String),
  recommendation: Schema.NullOr(Schema.String),
  createdAt: Schema.NullOr(Schema.String),
  /** The version of the open hub item for exactly this decision. */
  hubItem: Schema.NullOr(Schema.String),
});
export type GroupDecision = typeof GroupDecision.Type;

export const ProjectGroup = Schema.Struct({
  repositoryId: Schema.String,
  repository: Schema.String,
  groupId: Schema.String,
  project: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  stream: Schema.NullOr(Schema.String),
  status: knownOr(["active", "closed"]),
  leadThreadId: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  decisions: Schema.Array(GroupDecision),
  tasks: Schema.Array(GroupTask),
});
export type ProjectGroup = typeof ProjectGroup.Type;

/** One page of `GET /v1/groups`. The focus is the one over all pages. */
export const BridgeGroups = Schema.Struct({
  groups: Schema.Array(ProjectGroup),
  focus: Schema.NullOr(
    Schema.Struct({
      repositoryId: Schema.String,
      groupId: Schema.String,
      taskId: Schema.NullOr(Schema.String),
      decisionId: Schema.String,
    }),
  ),
  /** `scope` is a `repositoryId`. */
  problems: Schema.Array(BridgeProblem),
});
export type BridgeGroups = typeof BridgeGroups.Type;

/** A line of `git status`: its two letters and the path. */
const Changes = Schema.Array(Schema.Array(Schema.String));

const CleanupResource = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  removable: Schema.Boolean,
  disposition: Schema.NullOr(Schema.String),
});

export const SettlePreview = Schema.Struct({
  digest: Schema.String,
  headSha: Schema.String,
  workerThreadId: Schema.NullOr(Schema.String),
  integration: Schema.Struct({ proof: Schema.NullOr(Schema.String) }),
  changes: Changes,
  worktrees: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      /** Null for a detached or missing folder. Its recorded branches are not reported. */
      branch: Schema.NullOr(Schema.String),
      head: Schema.NullOr(Schema.String),
      class: Schema.String,
      removable: Schema.Boolean,
      disposition: Schema.NullOr(Schema.String),
      changes: Changes,
    }),
  ),
  simulators: Schema.Array(CleanupResource),
  buildOutputs: Schema.Array(CleanupResource),
});
export type SettlePreview = typeof SettlePreview.Type;

export const BridgeSettlePreparation = Schema.Struct({
  confirmation: BridgeConfirmation,
  /** The digest of the preview. */
  expected: Schema.String,
  preview: SettlePreview,
});
export type BridgeSettlePreparation = typeof BridgeSettlePreparation.Type;
