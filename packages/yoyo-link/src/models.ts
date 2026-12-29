import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { BridgeProblem } from "./hub.ts";
import { knownOr } from "./lenient.ts";

export const MODEL_LAYERS = ["global", "project", "thread", "task"] as const;
export type ModelLayer = (typeof MODEL_LAYERS)[number];

export const MODEL_ROLES = [
  "DISPATCHER",
  "HOST",
  "HANDOFF",
  "UI_A",
  "UI_B",
  "DESIGNERS",
  "JUDGE",
  "PLAN_REVIEWER",
  "PLAN_COUNCIL",
  "BLUE",
  "RED",
  "RED_LOGIC",
  "ARBITER",
  "CR_REVIEWER",
  "CR_COUNCIL",
] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export const ModelRoute = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  effort: Schema.String,
});
export type ModelRoute = typeof ModelRoute.Type;

/** One route, or the members of a group. */
export const RoleValue = Schema.Union([ModelRoute, Schema.Array(ModelRoute)]);
export type RoleValue = typeof RoleValue.Type;

/** Roles of a later bridge stay in it, so a save never drops them. */
export const RoleValues = Schema.Record(Schema.String, RoleValue);
export type RoleValues = typeof RoleValues.Type;

/** What the bridge knows about the thread of a read. */
export const BridgeScope = Schema.Struct({
  threadId: Schema.NullOr(Schema.String),
  /** The scope of the group for a lead or a Dispatcher, else the thread ID. */
  threadScope: Schema.NullOr(Schema.String),
  role: knownOr(["none", "lead", "dispatcher"]),
});
export type BridgeScope = typeof BridgeScope.Type;

/** The owner takes no model that is `unauthorized` or `temporary`. */
export const MODEL_ACCESS = ["subscribed", "unsubscribed", "unauthorized", "temporary"] as const;

export const ModelChoice = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  label: Schema.String,
  efforts: Schema.Array(Schema.String),
  defaultEffort: Schema.NullOr(Schema.String),
  access: knownOr(MODEL_ACCESS),
});
export type ModelChoice = typeof ModelChoice.Type;

export const EffectiveRole = Schema.Struct({
  value: RoleValue,
  /** A layer, the project's own settings, or the built-in value. */
  origin: knownOr([...MODEL_LAYERS, "plugin", "default"]),
  /** A recommendation sets it. */
  managed: Schema.Boolean,
  /** Null without a catalog. */
  available: Schema.NullOr(Schema.Boolean),
});
export type EffectiveRole = typeof EffectiveRole.Type;

export const DESIGN_MODES = ["dual-model", "external-handoff"] as const;
export type DesignMode = (typeof DESIGN_MODES)[number];

/** A layer without its own value has no key. */
const DesignLayer = Schema.Struct({
  uiDesign: Schema.optionalKey(Schema.NullOr(knownOr(DESIGN_MODES))),
  uiDesignPrompt: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const BridgeModels = Schema.Struct({
  scope: BridgeScope,
  catalogStatus: knownOr(["ok", "missing", "expired"]),
  catalog: Schema.Array(ModelChoice),
  layers: Schema.Struct({
    global: RoleValues.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    project: RoleValues.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    thread: RoleValues.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    task: RoleValues.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  }),
  /** What applies in the innermost place of this read. */
  effective: Schema.Record(Schema.String, EffectiveRole),
  presets: Schema.Record(Schema.String, RoleValues),
  policy: Schema.Struct({
    /** Only `ok` can be changed. */
    status: Schema.String,
    revision: Schema.NullOr(Schema.String),
    effective: DesignLayer,
    layers: Schema.Struct({
      global: DesignLayer.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
      project: DesignLayer.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
      thread: DesignLayer.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
      task: DesignLayer.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    }),
  }),
  problems: Schema.Array(BridgeProblem),
});
export type BridgeModels = typeof BridgeModels.Type;

const SavedPart = Schema.Struct({
  state: knownOr(["completed", "refused"]),
  revision: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.Struct({ code: Schema.String, message: Schema.String })),
});

/** `result` of a `save` with a design mode. One part can be saved without the other. */
export const SavedParts = Schema.Struct({
  parts: Schema.Struct({ models: SavedPart, uiDesign: SavedPart }),
});
export type SavedParts = typeof SavedParts.Type;
