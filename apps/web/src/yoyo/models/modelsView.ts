import {
  type BridgeModels,
  type DesignMode,
  type EffectiveRole,
  MODEL_LAYERS,
  MODEL_ROLES,
  type ModelLayer,
  type ModelRole,
  type ModelRoute,
} from "@t3tools/yoyo-link/models";

import { isUsable, routesOf } from "./routes";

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

/** A group whose members may differ, also if it has only one now. */
export const isGroup = (role: ModelRole): boolean => GROUP_SIZE[role] !== undefined;

const unknownRole = (role: ModelRole): RoleView => ({
  role,
  routes: [],
  origin: "elsewhere",
  isOwn: false,
  isManaged: false,
  isAvailable: null,
});

/** An inner layer or the project's own settings can hide the global value, so it is never guessed. */
const globalRole = (data: BridgeModels, role: ModelRole, effective: EffectiveRole): RoleView => {
  const own = data.layers.global[role];
  if (own === undefined) {
    return effective.origin === "default"
      ? { ...effectiveRole(role, effective, "global"), isOwn: false }
      : unknownRole(role);
  }
  const routes = routesOf(own);
  const isShown = effective.origin === "global";
  return {
    role,
    routes,
    origin: "global",
    isOwn: true,
    isManaged: isShown && effective.managed,
    isAvailable: isShown
      ? effective.available
      : hasCatalog(data)
        ? routes.every((route) => isUsable(route, data.catalog))
        : null,
  };
};

const effectiveRole = (
  role: ModelRole,
  { value, origin, managed, available }: EffectiveRole,
  layer: ModelLayer,
): RoleView => ({
  role,
  routes: routesOf(value),
  origin,
  isOwn: false,
  isManaged: managed && origin === layer,
  isAvailable: available,
});

export const hasCatalog = ({ catalogStatus, catalog }: BridgeModels): boolean =>
  catalogStatus === "ok" && catalog.length > 0;

const designOf = ({ policy }: BridgeModels, layer: ModelLayer): DesignView => {
  const own = policy.layers[layer];
  const shown = layer === "global" ? own : policy.effective;
  const isReadable = policy.status === "ok";
  return {
    mode: shown.uiDesign ?? (isReadable ? "dual-model" : "unknown"),
    prompt: shown.uiDesignPrompt ?? "",
    isOwn: own.uiDesign != null || own.uiDesignPrompt != null,
    canChange: isReadable && policy.revision !== null,
  };
};

/** What applies in one layer. `data` is a read with exactly the scope of this layer. */
export const modelsView = (data: BridgeModels, layer: ModelLayer): ModelsView | null => {
  const roles: Partial<Record<ModelRole, RoleView>> = {};
  for (const role of MODEL_ROLES) {
    const effective = data.effective[role];
    if (effective === undefined) return null;
    roles[role] =
      layer === "global"
        ? globalRole(data, role, effective)
        : {
            ...effectiveRole(role, effective, layer),
            isOwn: data.layers[layer][role] !== undefined,
          };
  }
  return {
    // Every role was set above, and a missing one has returned.
    roles: roles as Record<ModelRole, RoleView>,
    design: designOf(data, layer),
    hasCatalog: hasCatalog(data),
    isDispatcher: data.scope.role === "dispatcher",
  };
};

export const outerLayers = (layer: ModelLayer): ReadonlyArray<ModelLayer> =>
  MODEL_LAYERS.slice(0, MODEL_LAYERS.indexOf(layer));
