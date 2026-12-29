import type { BridgeModels } from "@t3tools/yoyo-link/models";
import { expect, it } from "vite-plus/test";

import { choice, recordedModels, route } from "../testkit/businessPages";
import {
  applyPreset,
  changeDesign,
  changeRole,
  draftProblems,
  draftSize,
  EMPTY_DRAFT,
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
