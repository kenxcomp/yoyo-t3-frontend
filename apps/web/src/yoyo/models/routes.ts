import type { ModelChoice, ModelRoute, RoleValue } from "@t3tools/yoyo-link/models";

/** One route or all members of a group, as a list. */
export const routesOf = (value: RoleValue): ReadonlyArray<ModelRoute> =>
  "provider" in value ? [value] : value;

export const isSameModel = (
  left: Pick<ModelRoute, "provider" | "model">,
  right: Pick<ModelRoute, "provider" | "model">,
): boolean => left.provider === right.provider && left.model === right.model;

/** The order of a group counts. */
export const areSameRoutes = (
  left: ReadonlyArray<ModelRoute>,
  right: ReadonlyArray<ModelRoute>,
): boolean =>
  left.length === right.length &&
  left.every((route, index) => {
    const other = right[index];
    return other !== undefined && isSameModel(route, other) && route.effort === other.effort;
  });

export const choiceOf = (
  route: Pick<ModelRoute, "provider" | "model">,
  catalog: ReadonlyArray<ModelChoice>,
): ModelChoice | null => catalog.find((choice) => isSameModel(choice, route)) ?? null;

/** The owner takes no other model. */
export const isSelectable = ({ access }: ModelChoice): boolean =>
  access !== "unauthorized" && access !== "temporary";

/** The effort that a model begins with. It is empty for a model without any. */
export const firstEffort = ({ defaultEffort, efforts }: ModelChoice): string =>
  defaultEffort ?? efforts[0] ?? "";

const hasEffort = ({ efforts }: ModelChoice, effort: string): boolean =>
  efforts.length === 0 ? effort === "" : efforts.includes(effort);

/** The owner refuses a route whose model or effort is not in the catalog. */
export const isUsable = (route: ModelRoute, catalog: ReadonlyArray<ModelChoice>): boolean => {
  const choice = choiceOf(route, catalog);
  return choice !== null && isSelectable(choice) && hasEffort(choice, route.effort);
};

export const keptEffort = (choice: ModelChoice, effort: string): string =>
  hasEffort(choice, effort) ? effort : firstEffort(choice);

/** The name of a model as the page writes it. */
export const labelOf = (
  route: Pick<ModelRoute, "provider" | "model">,
  catalog: ReadonlyArray<ModelChoice>,
): string => choiceOf(route, catalog)?.label || route.model;
