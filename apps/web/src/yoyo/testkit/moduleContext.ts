import { vi } from "vite-plus/test";

import type { SubmitResult } from "../delivery/delivery";
import { MODULE_START, type ModuleActions, type ModuleContext } from "../modulePlace";

export const noAnswer = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
} as const;

export function moduleContext(overrides: Partial<Omit<ModuleContext, "actions">> = {}) {
  const actions = {
    go: vi.fn<ModuleActions["go"]>(),
    openConversation: vi.fn<ModuleActions["openConversation"]>(),
    refresh: vi.fn<ModuleActions["refresh"]>(),
    prepareAnswer: vi.fn<ModuleActions["prepareAnswer"]>(async () => noAnswer),
    submit: vi.fn<ModuleActions["submit"]>(async (): Promise<SubmitResult> => ({ status: "sent" })),
    checkAgain: vi.fn<ModuleActions["checkAgain"]>(async () => noAnswer),
    lookAgain: vi.fn<ModuleActions["lookAgain"]>(),
    lookAtCleanup: vi.fn<ModuleActions["lookAtCleanup"]>(async () => noAnswer),
    startCleanup: vi.fn<ModuleActions["startCleanup"]>(async () => {}),
  };
  return {
    place: MODULE_START,
    deliveries: new Map(),
    hubWorking: false,
    threadTitle: () => null,
    repositoryName: () => null,
    ...overrides,
    actions,
  } satisfies ModuleContext;
}

export const turnOnHub = async () => {};
