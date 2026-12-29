import {
  type BridgeModels,
  type DesignMode,
  MODEL_LAYERS,
  type ModelLayer,
  type ModelRole,
  type ModelRoute,
} from "@t3tools/yoyo-link/models";

export const MODEL_STAGES = [
  { id: "lead", roles: ["DISPATCHER", "HOST", "HANDOFF"] },
  { id: "design", roles: ["UI_A", "UI_B"] },
  { id: "plan", roles: ["DESIGNERS", "JUDGE", "PLAN_REVIEWER", "PLAN_COUNCIL"] },
  { id: "build", roles: ["BLUE", "RED", "RED_LOGIC", "ARBITER"] },
  { id: "review", roles: ["CR_REVIEWER", "CR_COUNCIL"] },
] as const satisfies ReadonlyArray<{
  readonly id: string;
  readonly roles: ReadonlyArray<ModelRole>;
}>;
export type ModelStage = (typeof MODEL_STAGES)[number]["id"];

/** How many different models a role has. Every role that is not here has one. */
export const GROUP_SIZE: Partial<
  Record<ModelRole, { readonly min: number; readonly max: number }>
> = {
  DESIGNERS: { min: 3, max: 3 },
  PLAN_COUNCIL: { min: 1, max: 8 },
  CR_COUNCIL: { min: 1, max: 8 },
};

/** Where a value comes from. `elsewhere`: the project has another one, so the global one is unknown. */
export type RoleOrigin = ModelLayer | "plugin" | "default" | "elsewhere" | "unknown";

export interface RoleView {
  readonly role: ModelRole;
  /** One route, or all members of a group. Empty for `elsewhere`. */
  readonly routes: ReadonlyArray<ModelRoute>;
  readonly origin: RoleOrigin;
  /** The shown layer sets it. */
  readonly isOwn: boolean;
  /** A recommendation sets it. */
  readonly isManaged: boolean;
  /** Null without a catalog. */
  readonly isAvailable: boolean | null;
}

export interface DesignView {
  readonly mode: DesignMode | "unknown";
  readonly prompt: string;
  readonly isOwn: boolean;
  /** False if the policy can't be read. */
  readonly canChange: boolean;
}

export interface ModelsView {
  readonly roles: Readonly<Record<ModelRole, RoleView>>;
  readonly design: DesignView;
  /** T3 has given its models a moment ago, so a model can be chosen and saved. */
  readonly hasCatalog: boolean;
  readonly isDispatcher: boolean;
}

/** What applies in one layer. `data` is a read with exactly the scope of this layer. */
export const modelsView = (_data: BridgeModels, _layer: ModelLayer): ModelsView | null => null;

export const outerLayers = (layer: ModelLayer): ReadonlyArray<ModelLayer> =>
  MODEL_LAYERS.slice(0, MODEL_LAYERS.indexOf(layer));
