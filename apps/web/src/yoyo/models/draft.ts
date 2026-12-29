import type {
  BridgeModels,
  ModelLayer,
  ModelRole,
  ModelRoute,
  RoleValue,
  RoleValues,
} from "@t3tools/yoyo-link/models";
import type * as Schema from "effect/Schema";

import type { DesignChange, ModelsWrite } from "../writes/write";

export type RoleChange = ReadonlyArray<ModelRoute> | "inherit";

/** What the user has changed in one layer and not saved. It stays in the memory of the window. */
export interface LayerDraft {
  readonly roles: Partial<Readonly<Record<ModelRole, RoleChange>>>;
  /** The own value of the layer when a role was changed first. Null if it had none. */
  readonly before: Partial<Readonly<Record<ModelRole, RoleValue | null>>>;
  readonly design: DesignChange | null;
}

export const EMPTY_DRAFT: LayerDraft = { roles: {}, before: {}, design: null };

/** The number of changes, with the design method as one. */
export const draftSize = (_draft: LayerDraft): number => 0;

/** A change that gives the present value of the layer again takes the role out of the draft. */
export const changeRole = (
  draft: LayerDraft,
  _data: BridgeModels,
  _layer: ModelLayer,
  _role: ModelRole,
  _change: RoleChange,
): LayerDraft => draft;

export const changeDesign = (
  draft: LayerDraft,
  _data: BridgeModels,
  _layer: ModelLayer,
  _change: DesignChange,
): LayerDraft => draft;

/** Only the roles whose value differs from the shown one. `skipped` has roles with a model that is gone. */
export const applyPreset = (
  draft: LayerDraft,
  _data: BridgeModels,
  _layer: ModelLayer,
  _preset: RoleValues,
): { readonly draft: LayerDraft; readonly skipped: ReadonlyArray<ModelRole> } => ({
  draft,
  skipped: [],
});

/** The number of roles that `applyPreset` would change. */
export const presetSize = (
  _draft: LayerDraft,
  _data: BridgeModels,
  _layer: ModelLayer,
  _preset: RoleValues,
): number => 0;

/** The shown values of all roles as a preset, or the roles that have none that can be used. */
export const presetRoles = (
  _draft: LayerDraft,
  _data: BridgeModels,
  _layer: ModelLayer,
): { readonly roles: RoleValues } | { readonly blockedBy: ReadonlyArray<ModelRole> } => ({
  blockedBy: [],
});

export interface DraftProblems {
  /** Own roles of the layer with a model that can't be used. The owner refuses the whole layer. */
  readonly unavailable: ReadonlyArray<ModelRole>;
  /** Groups with too few members. */
  readonly incomplete: ReadonlyArray<ModelRole>;
  /** Changed roles whose saved value is not the one from before. */
  readonly moved: ReadonlyArray<ModelRole>;
}

export const draftProblems = (
  _draft: LayerDraft,
  _data: BridgeModels,
  _layer: ModelLayer,
): DraftProblems => ({ unavailable: [], incomplete: [], moved: [] });

/** The change that saves the draft, with its revision. Null if it is empty or can't be saved. */
export const saveChange = (
  _draft: LayerDraft,
  _given: {
    readonly data: BridgeModels;
    /** `revision` of the read. */
    readonly revision: string | null;
    readonly layer: ModelLayer;
  },
): Pick<ModelsWrite, "change" | "expected"> | null => null;

/** What was saved of a change, by its `result`. */
export type SavedResult =
  | { readonly saved: "all" }
  /** The owner's reason for the other part. */
  | { readonly saved: "models" | "design"; readonly reason: string | null };

export const savedResult = (_result: Schema.Json): SavedResult => ({ saved: "all" });

/** The draft after a save: what was sent and saved leaves it, later changes stay. */
export const afterSave = (draft: LayerDraft, _sent: LayerDraft, _result: SavedResult): LayerDraft =>
  draft;
