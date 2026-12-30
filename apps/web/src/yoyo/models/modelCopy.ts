import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ModelLayer, ModelRole } from "@t3tools/yoyo-link/models";
import { msg, useGT, useMessages } from "gt-react";

import type { ModelStage, RoleOrigin } from "./modelsView";

const NAMES: ReadonlyMap<string, string | undefined> = new Map(
  Object.entries(PROVIDER_DISPLAY_NAMES),
);

/** The name of a provider instance. One that the user has added has only its ID. */
export const providerName = (provider: string): string => NAMES.get(provider) ?? provider;

/** The name of a thinking depth. A model can have others, and they stay as they are. */
export function useEffortName() {
  const gt = useGT();
  return (effort: string): string => {
    switch (effort) {
      case "low":
        return gt({ context: "how long a model thinks" })`Low`;
      case "medium":
        return gt({ context: "how long a model thinks" })`Medium`;
      case "high":
        return gt({ context: "how long a model thinks" })`High`;
      case "xhigh":
        return gt({ context: "how long a model thinks" })`Very high`;
      case "max":
        return gt({ context: "how long a model thinks" })`Highest`;
      case "":
        return gt({ context: "how long a model thinks" })`Default`;
      default:
        return effort;
    }
  };
}

const ROLE_NAMES = {
  DISPATCHER: msg({ context: "a step of the work that a model does" })`Background scheduling`,
  HOST: msg({ context: "a step of the work that a model does" })`Runs the task`,
  HANDOFF: msg({ context: "a step of the work that a model does" })`Outside handover`,
  UI_A: msg({ context: "a step of the work that a model does" })`Designer A`,
  UI_B: msg({ context: "a step of the work that a model does" })`Designer B`,
  DESIGNERS: msg({ context: "a step of the work that a model does" })`Independent designs`,
  JUDGE: msg({ context: "a step of the work that a model does" })`Blind judge`,
  PLAN_REVIEWER: msg({ context: "a step of the work that a model does" })`Plan review`,
  PLAN_COUNCIL: msg({ context: "a step of the work that a model does" })`Joint plan review`,
  BLUE: msg({ context: "a step of the work that a model does" })`Writes the code`,
  RED: msg({ context: "a step of the work that a model does" })`Writes the tests`,
  RED_LOGIC: msg({ context: "a step of the work that a model does" })`Tests of complex logic`,
  ARBITER: msg({ context: "a step of the work that a model does" })`Settles disputes`,
  CR_REVIEWER: msg({ context: "a step of the work that a model does" })`Review`,
  CR_COUNCIL: msg({ context: "a step of the work that a model does" })`Joint review`,
} satisfies Record<ModelRole, unknown>;

export function useRoleName() {
  const m = useMessages();
  return (role: ModelRole): string => m(ROLE_NAMES[role]);
}

const STAGE_NAMES = {
  lead: msg({ context: "a stage of the work" })`Lead and hand over`,
  design: msg({ context: "a stage of the work" })`Interface design`,
  plan: msg({ context: "a stage of the work" })`Plan and review`,
  build: msg({ context: "a stage of the work" })`Build and test`,
  review: msg({ context: "a stage of the work" })`Code review`,
} satisfies Record<ModelStage, unknown>;

export function useStageName() {
  const m = useMessages();
  return (stage: ModelStage): string => m(STAGE_NAMES[stage]);
}

const LAYER_NAMES = {
  global: msg({ context: "where a setting applies" })`Global`,
  project: msg({ context: "where a setting applies" })`Project`,
  thread: msg({ context: "where a setting applies" })`Project group`,
  task: msg({ context: "where a setting applies" })`This task`,
} satisfies Record<ModelLayer, unknown>;

export function useLayerName() {
  const m = useMessages();
  return (layer: ModelLayer): string => m(LAYER_NAMES[layer]);
}

/** Where a value comes from. */
export function useOriginText() {
  const gt = useGT();
  const layerName = useLayerName();
  return (origin: RoleOrigin): string => {
    switch (origin) {
      case "plugin":
        return gt({ context: "where a setting comes from" })`the project's own settings`;
      case "default":
        return gt({ context: "where a setting comes from" })`default`;
      case "elsewhere":
        return gt`set separately in “${{ layer: layerName("project") }}”`;
      case "unknown":
        return gt({ context: "where a setting comes from" })`from the layer above`;
      default:
        return gt`from “${{ layer: layerName(origin) }}”`;
    }
  };
}
