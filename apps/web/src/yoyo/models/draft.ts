import {
  type BridgeModels,
  MODEL_ROLES,
  type ModelLayer,
  type ModelRole,
  type ModelRoute,
  type RoleValue,
  type RoleValues,
  SavedParts,
} from "@t3tools/yoyo-link/models";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { DesignChange, ModelsWrite } from "../writes/write";
import {
  GROUP_SIZE,
  hasCatalog,
  isGroup,
  modelsView,
  outerLayers,
  type RoleOrigin,
  type RoleView,
} from "./modelsView";
import { areSameRoutes, isUsable, routesOf } from "./routes";

export type RoleChange = ReadonlyArray<ModelRoute> | "inherit";

/** What the user has changed in one layer and not saved. It stays in the memory of the window. */
export interface LayerDraft {
  readonly roles: Partial<Readonly<Record<ModelRole, RoleChange>>>;
  /** The own value of the layer when a role was changed first. Null if it had none. */
  readonly before: Partial<Readonly<Record<ModelRole, RoleValue | null>>>;
  readonly design: DesignChange | null;
  /** The own design of the layer when it was changed first. Only with a `design`. */
  readonly designBefore?: OwnDesign;
}

export const EMPTY_DRAFT: LayerDraft = { roles: {}, before: {}, design: null };

/** The number of changes, with the design method as one. */
export const draftSize = (draft: LayerDraft): number =>
  changedRoles(draft).length + (draft.design === null ? 0 : 1);

const changedRoles = (draft: LayerDraft): ReadonlyArray<ModelRole> =>
  MODEL_ROLES.filter((role) => draft.roles[role] !== undefined);

const without = <Value>(
  record: Partial<Readonly<Record<ModelRole, Value>>>,
  role: ModelRole,
): Partial<Readonly<Record<ModelRole, Value>>> => {
  const { [role]: _left, ...rest } = record;
  return rest as Partial<Readonly<Record<ModelRole, Value>>>;
};

/** A change that gives the present value of the layer again takes the role out of the draft. */
export const changeRole = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  role: ModelRole,
  change: RoleChange,
): LayerDraft => {
  const own = data.layers[layer][role] ?? null;
  const isBack =
    change === "inherit" ? own === null : own !== null && areSameRoutes(change, routesOf(own));
  if (isBack) {
    return { ...draft, roles: without(draft.roles, role), before: without(draft.before, role) };
  }
  const before = draft.roles[role] === undefined ? own : (draft.before[role] ?? null);
  return {
    ...draft,
    roles: { ...draft.roles, [role]: change },
    before: { ...draft.before, [role]: before },
  };
};

/** What applies if the layer sets nothing itself. */
export const inheritedDesign = ({ policy }: BridgeModels, layer: ModelLayer) => {
  const outer = outerLayers(layer)
    .toReversed()
    .map((of) => policy.layers[of]);
  return {
    mode: outer.find(({ uiDesign }) => uiDesign != null)?.uiDesign ?? ("dual-model" as const),
    prompt: outer.find(({ uiDesignPrompt }) => uiDesignPrompt != null)?.uiDesignPrompt ?? "",
  };
};

/** What the layer sets itself. */
export const ownDesign = ({ policy }: BridgeModels, layer: ModelLayer) => {
  const { uiDesign, uiDesignPrompt } = policy.layers[layer];
  return { mode: uiDesign ?? null, prompt: uiDesignPrompt ?? null };
};

type OwnDesign = Readonly<ReturnType<typeof ownDesign>>;

const withoutDesign = ({ designBefore: _left, ...draft }: LayerDraft): LayerDraft => ({
  ...draft,
  design: null,
});

export const changeDesign = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  change: DesignChange,
): LayerDraft => {
  const own = ownDesign(data, layer);
  if (change.mode === own.mode && change.prompt === own.prompt) return withoutDesign(draft);
  const designBefore = draft.design === null ? own : (draft.designBefore ?? own);
  return { ...draft, design: change, designBefore };
};

/** What the page shows for a role. An inherited value is null if only a new read can tell it. */
export interface DraftedRole {
  readonly routes: ReadonlyArray<ModelRoute> | null;
  readonly origin: RoleOrigin;
  readonly isOwn: boolean;
  readonly isManaged: boolean;
  readonly isAvailable: boolean | null;
  readonly isChanged: boolean;
}

/** The project's own settings can lie between the layers `project` and `global`. */
const inheritedRole = (
  data: BridgeModels,
  layer: ModelLayer,
  role: ModelRole,
): { readonly routes: ReadonlyArray<ModelRoute>; readonly origin: ModelLayer } | null => {
  for (const outer of outerLayers(layer).toReversed()) {
    if (outer === "global") return null;
    const value = data.layers[outer][role];
    if (value !== undefined) return { routes: routesOf(value), origin: outer };
  }
  return null;
};

export const draftedRole = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  shown: RoleView,
): DraftedRole => {
  const change = draft.roles[shown.role];
  if (change === undefined) {
    const { routes, origin, isOwn, isManaged, isAvailable } = shown;
    const isUnknown = origin === "elsewhere" || routes.length === 0;
    return {
      routes: isUnknown ? null : routes,
      origin,
      isOwn,
      isManaged,
      isAvailable,
      isChanged: false,
    };
  }
  const availability = (routes: ReadonlyArray<ModelRoute>) =>
    hasCatalog(data) ? routes.every((route) => isUsable(route, data.catalog)) : null;
  if (change !== "inherit") {
    return {
      routes: change,
      origin: layer,
      isOwn: true,
      isManaged: false,
      isAvailable: availability(change),
      isChanged: true,
    };
  }
  const inherited = inheritedRole(data, layer, shown.role);
  return {
    routes: inherited?.routes ?? null,
    origin: inherited?.origin ?? "unknown",
    isOwn: false,
    isManaged: false,
    isAvailable: inherited === null ? null : availability(inherited.routes),
    isChanged: true,
  };
};

const presetChanges = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  preset: RoleValues,
): {
  readonly changes: ReadonlyArray<readonly [ModelRole, ReadonlyArray<ModelRoute>]>;
  readonly skipped: ReadonlyArray<ModelRole>;
} => {
  const view = modelsView(data, layer);
  const changes: Array<readonly [ModelRole, ReadonlyArray<ModelRoute>]> = [];
  const skipped: ModelRole[] = [];
  for (const role of MODEL_ROLES) {
    const value = preset[role];
    if (view === null || value === undefined) continue;
    const routes = routesOf(value);
    const shown = draftedRole(draft, data, layer, view.roles[role]).routes;
    if (shown !== null && areSameRoutes(shown, routes)) continue;
    if (routes.every((route) => isUsable(route, data.catalog))) changes.push([role, routes]);
    else skipped.push(role);
  }
  return { changes, skipped };
};

/** Only the roles whose value differs from the shown one. `skipped` has roles with a model that is gone. */
export const applyPreset = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  preset: RoleValues,
): { readonly draft: LayerDraft; readonly skipped: ReadonlyArray<ModelRole> } => {
  const { changes, skipped } = presetChanges(draft, data, layer, preset);
  return {
    draft: changes.reduce(
      (next, [role, routes]) => changeRole(next, data, layer, role, routes),
      draft,
    ),
    skipped,
  };
};

/** The number of roles that `applyPreset` would change. */
export const presetSize = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  preset: RoleValues,
): number => presetChanges(draft, data, layer, preset).changes.length;

/** One route as an object and a group as a list, as the owner stores them. */
const valueOf = (role: ModelRole, routes: ReadonlyArray<ModelRoute>): RoleValue | null =>
  isGroup(role) ? routes : (routes[0] ?? null);

const isIncomplete = (role: ModelRole, routes: ReadonlyArray<ModelRoute>): boolean =>
  routes.length < (GROUP_SIZE[role]?.min ?? 1);

/** The shown values of all roles as a preset, or the roles that have none that can be used. */
export const presetRoles = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
): { readonly roles: RoleValues } | { readonly blockedBy: ReadonlyArray<ModelRole> } => {
  const view = modelsView(data, layer);
  const roles: Record<string, RoleValue> = {};
  const blockedBy: ModelRole[] = [];
  for (const role of MODEL_ROLES) {
    const shown = view === null ? null : draftedRole(draft, data, layer, view.roles[role]);
    const routes = shown?.routes ?? [];
    const value = valueOf(role, routes);
    if (value === null || shown?.isAvailable !== true || isIncomplete(role, routes)) {
      blockedBy.push(role);
    } else roles[role] = value;
  }
  return blockedBy.length > 0 ? { blockedBy } : { roles };
};

export interface DraftProblems {
  /** Own roles of the layer with a model that can't be used. The owner refuses the whole layer. */
  readonly unavailable: ReadonlyArray<ModelRole>;
  /** Groups with too few members. */
  readonly incomplete: ReadonlyArray<ModelRole>;
  /** Changed roles whose saved value is not the one from before. */
  readonly moved: ReadonlyArray<ModelRole>;
  /** The same for a changed design. */
  readonly isDesignMoved: boolean;
}

/** The full layer with the draft. A role of a later bridge stays as it is. */
const payloadRoles = (draft: LayerDraft, data: BridgeModels, layer: ModelLayer): RoleValues => {
  const roles: Record<string, RoleValue> = { ...data.layers[layer] };
  for (const role of changedRoles(draft)) {
    const change = draft.roles[role];
    if (change === undefined) continue;
    const value = change === "inherit" ? null : valueOf(role, change);
    if (value === null) delete roles[role];
    else roles[role] = value;
  }
  return roles;
};

const areSameValues = (left: RoleValue | null, right: RoleValue | null): boolean =>
  left === null || right === null ? left === right : areSameRoutes(routesOf(left), routesOf(right));

/** The owner trims a prompt, and keeps an empty one only to hide a prompt of an outer layer. */
const storedPrompt = (data: BridgeModels, layer: ModelLayer, prompt: string | null) => {
  const trimmed = prompt?.trim() ?? null;
  return trimmed === "" && inheritedDesign(data, layer).prompt === "" ? null : trimmed;
};

const isDesignMoved = (draft: LayerDraft, data: BridgeModels, layer: ModelLayer): boolean => {
  const { design, designBefore: before } = draft;
  if (design === null || before === undefined || data.policy.status !== "ok") return false;
  const now = ownDesign(data, layer);
  return (
    before.mode !== now.mode ||
    storedPrompt(data, layer, before.prompt) !== storedPrompt(data, layer, now.prompt)
  );
};

export const draftProblems = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
): DraftProblems => {
  const changed = changedRoles(draft);
  const design = { isDesignMoved: isDesignMoved(draft, data, layer) };
  if (changed.length === 0) return { unavailable: [], incomplete: [], moved: [], ...design };
  const payload = payloadRoles(draft, data, layer);
  const isOwnGone = (role: ModelRole) => {
    const effective = data.effective[role];
    return (
      draft.roles[role] === undefined &&
      effective?.origin === layer &&
      effective.available === false
    );
  };
  const routesIn = (role: ModelRole) => {
    const value = payload[role];
    return value === undefined ? null : routesOf(value);
  };
  return {
    unavailable: MODEL_ROLES.filter((role) => {
      const routes = routesIn(role);
      if (routes === null) return false;
      return isOwnGone(role) || !routes.every((route) => isUsable(route, data.catalog));
    }),
    incomplete: MODEL_ROLES.filter((role) => {
      const change = draft.roles[role];
      if (change !== undefined && change !== "inherit") return isIncomplete(role, change);
      const routes = routesIn(role);
      return routes !== null && isIncomplete(role, routes);
    }),
    moved: changed.filter(
      (role) => !areSameValues(draft.before[role] ?? null, data.layers[layer][role] ?? null),
    ),
    ...design,
  };
};

/** What the layer itself has now for the parts of a draft that were changed elsewhere. */
export interface MovedValues {
  /** Null for a role that it has no value for any more. */
  readonly roles: Partial<Readonly<Record<ModelRole, RoleValue | null>>>;
  readonly design: OwnDesign | null;
}

/** Null if nothing under the draft was changed elsewhere. */
export const movedValues = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
): MovedValues | null => {
  const { moved, isDesignMoved: isMoved } = draftProblems(draft, data, layer);
  if (moved.length === 0 && !isMoved) return null;
  return {
    roles: Object.fromEntries(moved.map((role) => [role, data.layers[layer][role] ?? null])),
    design: isMoved ? ownDesign(data, layer) : null,
  };
};

/** The change that saves the draft, with its revision. Null if it is empty or can't be saved. */
export const saveChange = (
  draft: LayerDraft,
  given: {
    readonly data: BridgeModels;
    /** `revision` of the read. */
    readonly revision: string | null;
    readonly layer: ModelLayer;
  },
): Pick<ModelsWrite, "change" | "expected"> | null => {
  const { data, revision, layer } = given;
  const { design } = draft;
  const policy = data.policy.status === "ok" ? data.policy.revision : null;
  if (design !== null && policy === null) return null;
  if (changedRoles(draft).length === 0) {
    return design === null || policy === null
      ? null
      : {
          expected: policy,
          change: { action: "uiDesign.save", params: { scope: layer, ...design } },
        };
  }
  const { unavailable, incomplete } = draftProblems(draft, data, layer);
  if (revision === null || unavailable.length > 0 || incomplete.length > 0) return null;
  const roles = payloadRoles(draft, data, layer);
  return {
    expected: revision,
    change: {
      action: "save",
      params: {
        scope: layer,
        roles,
        ...(design === null || policy === null
          ? {}
          : { uiDesign: { ...design, expected: policy } }),
      },
    },
  };
};

/** What was saved of a change, by its `result`. */
export type SavedResult =
  | { readonly saved: "all" }
  /** The owner's reason for the other part. */
  | { readonly saved: "models" | "design"; readonly reason: string | null };

const decodeParts = Schema.decodeUnknownOption(SavedParts);

export const savedResult = (result: Schema.Json): SavedResult => {
  const decoded = Option.getOrNull(decodeParts(result));
  if (decoded === null) return { saved: "all" };
  const { models, uiDesign } = decoded.parts;
  if (models.state !== "completed") {
    return { saved: "design", reason: models.error?.message ?? null };
  }
  return uiDesign.state === "completed"
    ? { saved: "all" }
    : { saved: "models", reason: uiDesign.error?.message ?? null };
};

const isSameChange = (left: RoleChange, right: RoleChange): boolean =>
  left === "inherit" || right === "inherit" ? left === right : areSameRoutes(left, right);

/** The draft after a save: what was sent and saved leaves it, later changes stay. */
export const afterSave = (draft: LayerDraft, sent: LayerDraft, result: SavedResult): LayerDraft => {
  let next = draft;
  for (const role of result.saved === "design" ? [] : changedRoles(sent)) {
    const saved = sent.roles[role];
    const now = next.roles[role];
    if (saved === undefined || now === undefined) continue;
    next = isSameChange(now, saved)
      ? { ...next, roles: without(next.roles, role), before: without(next.before, role) }
      : {
          ...next,
          // The page itself has made this value, so it did not change elsewhere.
          before: { ...next.before, [role]: saved === "inherit" ? null : valueOf(role, saved) },
        };
  }
  if (result.saved === "models" || sent.design === null || next.design === null) return next;
  return next.design.mode === sent.design.mode && next.design.prompt === sent.design.prompt
    ? withoutDesign(next)
    : { ...next, designBefore: sent.design };
};
