import {
  type BridgeModels,
  MODEL_ROLES,
  type ModelChoice,
  type ModelRoute,
} from "@t3tools/yoyo-link/models";
import type { RetryCombo } from "@t3tools/yoyo-link/retry";

import { choiceOf, isSelectable, keptEffort, labelOf, routesOf } from "../models/routes";
import {
  COMBO_NAME_LIMIT,
  COMBOS_LIMIT,
  isHidden,
  type Moment,
  type PickedModel,
  type RetryView,
  SUGGESTIONS,
} from "./retryView";

type Named = Pick<ModelRoute, "provider" | "model">;

const namesOf = (rows: ReadonlyArray<{ provider: string | null; model: string | null }>) =>
  rows.flatMap(({ provider, model }): Named[] =>
    provider === null || model === null ? [] : [{ provider, model }],
  );

export const suggestedModels = (given: {
  readonly view: RetryView;
  readonly moment: Moment;
  readonly combos: ReadonlyArray<RetryCombo>;
  readonly models: BridgeModels;
}): ReadonlyArray<ModelChoice> => {
  const { view, moment, combos, models } = given;
  const last = [...(view.session === null ? [] : [view.session]), ...view.open, ...view.earlier]
    .filter((session) => !isHidden(session))
    .toSorted((left, right) => right.createdAt - left.createdAt)
    .at(0);
  const names = [
    ...namesOf(last?.candidates ?? []),
    ...combos.flatMap(({ routes }) => routes),
    ...namesOf(moment.round === null ? [] : [moment.round]),
    ...MODEL_ROLES.flatMap((role) => {
      const effective = models.effective[role];
      return effective === undefined ? [] : routesOf(effective.value);
    }),
  ];
  const choices = names.flatMap((name) => {
    const choice = choiceOf(name, models.catalog);
    return choice !== null && isSelectable(choice) ? [choice] : [];
  });
  return [...new Set(choices)].slice(0, SUGGESTIONS);
};

export const useableCombo = (
  combo: RetryCombo,
  catalog: ReadonlyArray<ModelChoice>,
): { readonly picked: ReadonlyArray<PickedModel>; readonly missing: ReadonlyArray<string> } => {
  const picked: PickedModel[] = [];
  const missing: string[] = [];
  for (const route of combo.routes) {
    const choice = choiceOf(route, catalog);
    if (choice === null || !isSelectable(choice)) {
      missing.push(route.model);
      continue;
    }
    picked.push({
      provider: route.provider,
      model: route.model,
      effort: keptEffort(choice, route.effort),
      label: labelOf(route, catalog),
    });
  }
  return { picked, missing };
};

export const comboNameState = (
  name: string,
  combos: ReadonlyArray<RetryCombo>,
): "ok" | "empty" | "too_long" | "replaces" | "full" => {
  const wanted = name.trim();
  if (wanted === "") return "empty";
  if (Array.from(wanted).length > COMBO_NAME_LIMIT) return "too_long";
  if (combos.some((combo) => combo.name === wanted)) return "replaces";
  return combos.length >= COMBOS_LIMIT ? "full" : "ok";
};
