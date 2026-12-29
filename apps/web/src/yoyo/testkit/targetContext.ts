import { vi } from "vite-plus/test";

import type { TargetActions, TargetContext } from "../target/targetContext";

/** Every action answers with a failure that changes nothing. A test replaces what it needs. */
export function targetContext(overrides: Partial<Omit<TargetContext, "targetActions">> = {}) {
  const targetActions = {
    choose: vi.fn<TargetActions["choose"]>(),
    write: vi.fn<TargetActions["write"]>(async () => ({ status: "not_now" })),
    lookAtWrite: vi.fn<TargetActions["lookAtWrite"]>(async () => ({ status: "unknown" })),
    prepareAdoption: vi.fn<TargetActions["prepareAdoption"]>(async () => ({ status: "not_now" })),
    planRetry: vi.fn<TargetActions["planRetry"]>(async () => ({ status: "not_now" })),
    lookAtPlan: vi.fn<TargetActions["lookAtPlan"]>(async () => {}),
    startRetry: vi.fn<TargetActions["startRetry"]>(async () => ({ status: "changed" })),
    loadUses: vi.fn<TargetActions["loadUses"]>(async () => null),
    loadFiles: vi.fn<TargetActions["loadFiles"]>(async () => null),
  };
  return {
    projects: [],
    shown: null,
    facts: "published",
    writes: new Map(),
    openPlans: new Set<string>(),
    unansweredPlans: new Set<string>(),
    settledPlans: new Map(),
    localRounds: new Map(),
    ...overrides,
    targetActions,
  } satisfies TargetContext;
}
