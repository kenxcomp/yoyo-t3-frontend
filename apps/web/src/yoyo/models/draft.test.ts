import type { BridgeModels } from "@t3tools/yoyo-link/models";
import { expect, it } from "vite-plus/test";

import { choice, recordedModels, route } from "../testkit/businessPages";
import {
  afterSave,
  applyPreset,
  changeDesign,
  changeRole,
  draftProblems,
  draftSize,
  EMPTY_DRAFT,
  type LayerDraft,
  movedValues,
  presetRoles,
  saveChange,
} from "./draft";

const a = route("a");
const b = route("b");
const c = route("c");
const models: BridgeModels = {
  ...recordedModels,
  catalogStatus: "ok",
  catalog: ["a", "b", "c"].map((name) => choice(name)),
  layers: { global: {}, project: { HOST: a, RED: c, FUTURE_ROLE: b }, thread: {}, task: {} },
  effective: {
    ...Object.fromEntries(
      Object.keys(recordedModels.effective).map((role) => [
        role,
        {
          origin: "default",
          value: role === "DESIGNERS" ? [a, b, c] : role.endsWith("COUNCIL") ? [a, b] : a,
          managed: false,
          available: true,
        },
      ]),
    ),
    HOST: { origin: "project", value: a, managed: false, available: true },
    RED: { origin: "project", value: c, managed: false, available: true },
    UI_B: { origin: "default", value: b, managed: false, available: true },
  },
  policy: {
    ...recordedModels.policy,
    status: "ok",
    revision: "design-revision",
    effective: { uiDesign: "dual-model" },
    layers: { global: {}, project: {}, thread: {}, task: {} },
  },
};
const layer = "project";
const given = { data: models, revision: "role-revision", layer } as const;
const external = { mode: "external-handoff", prompt: "Use the brief" } as const;

it("YM-02 saves the complete own layer, including unknown roles, and removes inherited roles", () => {
  let draft = changeRole(EMPTY_DRAFT, models, layer, "HOST", "inherit");
  draft = changeRole(draft, models, layer, "UI_A", [c]);
  draft = changeRole(draft, models, layer, "DESIGNERS", [c, b, a]);
  expect(draftSize(draft)).toBe(3);
  expect(saveChange(draft, given)).toEqual({
    expected: "role-revision",
    change: {
      action: "save",
      params: { scope: layer, roles: { RED: c, FUTURE_ROLE: b, UI_A: c, DESIGNERS: [c, b, a] } },
    },
  });
  expect(changeRole(draft, models, layer, "HOST", [a]).roles).not.toHaveProperty("HOST");
  expect(changeRole(EMPTY_DRAFT, models, layer, "UI_B", "inherit")).toEqual(EMPTY_DRAFT);
});

it("YM-02 a preset skips invalid routes and preserves difference and group-size validation", () => {
  const { draft, skipped } = applyPreset(EMPTY_DRAFT, models, layer, {
    HOST: a,
    UI_A: c,
    UI_B: route("missing"),
    RED: route("b", "unsupported"),
  });
  expect(skipped.toSorted()).toEqual(["RED", "UI_B"]);
  expect(draft.roles).toEqual({ UI_A: [c] });
  expect(presetRoles(draft, models, layer)).toMatchObject({ roles: { HOST: a, UI_A: c, UI_B: b } });
  const incomplete = changeRole(draft, models, layer, "DESIGNERS", [a, b]);
  expect(draftProblems(incomplete, models, layer).incomplete).toContain("DESIGNERS");
  expect(saveChange(incomplete, given)).toBeNull();
  expect(presetRoles(incomplete, models, layer)).toEqual({ blockedBy: ["DESIGNERS"] });
});

it("YM-02 keeps design independently writable when an unchanged own route is unavailable", () => {
  const unavailable: BridgeModels = {
    ...models,
    effective: { ...models.effective, RED: { ...models.effective.RED!, available: false } },
  };
  const design = changeDesign(EMPTY_DRAFT, unavailable, layer, external);
  expect(saveChange(design, { ...given, data: unavailable, revision: null })).toEqual({
    expected: "design-revision",
    change: { action: "uiDesign.save", params: { scope: layer, ...external } },
  });
  const mixed = changeRole(design, unavailable, layer, "HOST", [b]);
  expect(draftProblems(mixed, unavailable, layer).unavailable).toEqual(["RED"]);
  expect(saveChange(mixed, { ...given, data: unavailable })).toBeNull();
  expect(saveChange(mixed, given)).toEqual({
    expected: "role-revision",
    change: {
      action: "save",
      params: {
        scope: layer,
        roles: { HOST: b, RED: c, FUTURE_ROLE: b },
        uiDesign: { ...external, expected: "design-revision" },
      },
    },
  });
  const withOwnDesign = {
    ...models,
    policy: {
      ...models.policy,
      layers: {
        ...models.policy.layers,
        project: { uiDesign: external.mode, uiDesignPrompt: external.prompt },
      },
    },
  };
  const inherit = changeDesign(EMPTY_DRAFT, withOwnDesign, layer, { mode: null, prompt: null });
  expect(saveChange(inherit, { ...given, data: withOwnDesign })).toEqual({
    expected: "design-revision",
    change: { action: "uiDesign.save", params: { scope: layer, mode: null, prompt: null } },
  });
  expect(saveChange(EMPTY_DRAFT, given)).toBeNull();
  expect(saveChange(mixed, { ...given, revision: null })).toBeNull();
});

const withDesign = (
  own: BridgeModels["policy"]["layers"]["project"],
  revision = "later-design-revision",
): BridgeModels => ({
  ...models,
  policy: { ...models.policy, revision, layers: { ...models.policy.layers, project: own } },
});
const isMoved = (draft: LayerDraft, data: BridgeModels) =>
  draftProblems(draft, data, layer).isDesignMoved;

it("YM-04 reports a design that changed elsewhere, and the next save uses its new revision", () => {
  const elsewhere = withDesign({ uiDesign: "external-handoff", uiDesignPrompt: "From elsewhere" });
  const alone = changeDesign(EMPTY_DRAFT, models, layer, external);
  const mixed = changeRole(alone, models, layer, "HOST", [b]);
  for (const draft of [alone, mixed]) {
    expect(isMoved(draft, models)).toBe(false);
    expect(isMoved(draft, elsewhere)).toBe(true);
    // More typing after it does not make the other value the base.
    const typed = changeDesign(draft, elsewhere, layer, { ...external, prompt: "Use the brief!" });
    expect(isMoved(typed, elsewhere)).toBe(true);
    const back = changeDesign(typed, elsewhere, layer, {
      mode: "external-handoff",
      prompt: "From elsewhere",
    });
    expect(back.design).toBeNull();
    expect(isMoved(back, models)).toBe(false);
  }
  expect(draftProblems(mixed, elsewhere, layer).moved).toEqual([]);
  expect(saveChange(alone, { ...given, data: elsewhere })?.expected).toBe("later-design-revision");
  const unreadable = { ...elsewhere, policy: { ...elsewhere.policy, status: "damaged" as const } };
  expect(isMoved(alone, unreadable)).toBe(false);
});

it("YM-04 the page's own save is the base for what was typed after it", () => {
  const sent = changeDesign(EMPTY_DRAFT, models, layer, { ...external, prompt: "Use the brief " });
  const typed = changeDesign(sent, models, layer, { ...external, prompt: "Use the brief twice" });
  const later = afterSave(typed, sent, { saved: "all" });
  // The owner stores the prompt without the space at its end.
  const saved = withDesign({ uiDesign: "external-handoff", uiDesignPrompt: "Use the brief" });
  expect(later.design?.prompt).toBe("Use the brief twice");
  expect(isMoved(later, saved)).toBe(false);
  expect(isMoved(later, withDesign({ uiDesign: "dual-model" }))).toBe(true);
  // Only the models were saved, so the design still has its first base.
  const partly = afterSave(typed, sent, { saved: "models", reason: null });
  expect(isMoved(partly, models)).toBe(false);
  expect(isMoved(partly, saved)).toBe(true);
  expect(afterSave(sent, sent, { saved: "all" })).toEqual(EMPTY_DRAFT);
});

it("YM-04 names the present values of exactly what moved under a draft", () => {
  const withHost = (data: BridgeModels, value: BridgeModels["layers"]["project"][string]) => ({
    ...data,
    layers: { ...data.layers, project: { ...data.layers.project, HOST: value } },
  });
  const other = (prompt: string) =>
    ({ uiDesign: "external-handoff", uiDesignPrompt: prompt }) as const;
  const design = changeDesign(EMPTY_DRAFT, models, layer, external);
  const role = changeRole(EMPTY_DRAFT, models, layer, "HOST", [b]);
  const both = changeRole(design, models, layer, "HOST", [b]);
  for (const draft of [EMPTY_DRAFT, design, role, both]) {
    expect(movedValues(draft, models, layer)).toBeNull();
  }
  const once = withHost(withDesign(other("Once")), c);
  // The second change of the design leaves the revision and the roles of the models as they were.
  const twice = withHost(withDesign(other("Twice")), c);
  const own = (prompt: string) => ({ mode: "external-handoff", prompt });
  expect(movedValues(design, once, layer)).toEqual({ roles: {}, design: own("Once") });
  expect(movedValues(role, once, layer)).toEqual({ roles: { HOST: c }, design: null });
  expect(movedValues(role, twice, layer)).toEqual(movedValues(role, once, layer));
  expect(movedValues(both, once, layer)).toEqual({ roles: { HOST: c }, design: own("Once") });
  expect(movedValues(both, twice, layer)).toEqual({ roles: { HOST: c }, design: own("Twice") });
  const { HOST: _gone, ...rest } = models.layers.project;
  const removed = { ...models, layers: { ...models.layers, project: rest } };
  expect(movedValues(both, removed, layer)).toEqual({ roles: { HOST: null }, design: null });
});
