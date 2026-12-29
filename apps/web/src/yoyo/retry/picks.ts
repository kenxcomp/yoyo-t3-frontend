import type { ModelChoice, ModelRoute } from "@t3tools/yoyo-link/models";

import { choiceOf, firstEffort } from "../models/routes";
import { modelKey, type RetryForm } from "./retryMemory";
import { MODELS_LIMIT, type PickedModel } from "./retryView";

export type Model = Pick<PickedModel, "provider" | "model" | "label">;

/** The models that the user has picked, with the thinking depth of each one. */
export function picksOf(given: {
  readonly form: RetryForm;
  readonly change: (next: Partial<RetryForm>) => void;
  readonly catalog: ReadonlyArray<ModelChoice>;
}) {
  const { form, change, catalog } = given;
  const { picked, efforts } = form;
  const isPicked = (model: Model) => picked.some((route) => modelKey(route) === modelKey(model));
  const effortOf = (model: Model): string => {
    const chosen = efforts[modelKey(model)];
    if (chosen !== undefined) return chosen;
    const own = picked.find((route) => modelKey(route) === modelKey(model));
    if (own !== undefined) return own.effort;
    const choice = choiceOf(model, catalog);
    return choice === null ? "" : firstEffort(choice);
  };
  const routes = picked.map((route): ModelRoute => ({
    provider: route.provider,
    model: route.model,
    effort: effortOf(route),
  }));
  return {
    routes,
    isPicked,
    effortOf,
    isFull: picked.length >= MODELS_LIMIT,
    toggle: (model: Model) => {
      if (isPicked(model)) {
        change({ picked: picked.filter((route) => modelKey(route) !== modelKey(model)) });
      } else if (picked.length < MODELS_LIMIT) {
        const { provider, model: id, label } = model;
        const effort = effortOf(model);
        change({ picked: [...picked, { provider, model: id, label, effort }] });
      }
    },
    chooseEffort: (model: Model, effort: string) =>
      change({ efforts: { ...efforts, [modelKey(model)]: effort } }),
    /** A combination brings its own thinking depths. */
    replace: (next: ReadonlyArray<PickedModel>) =>
      change({
        picked: next.slice(0, MODELS_LIMIT),
        efforts: {
          ...efforts,
          ...Object.fromEntries(next.map((route) => [modelKey(route), route.effort])),
        },
      }),
  };
}

export type Picks = ReturnType<typeof picksOf>;
