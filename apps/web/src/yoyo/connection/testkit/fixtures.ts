import type { BridgeContexts, BridgeService } from "@t3tools/yoyo-link/bridge";
import type { YoyoContexts } from "@t3tools/yoyo-link/companion";

export const capability = { mode: "embedded", reason: "connected", contractVersion: 1 } as const;
export const registration = { status: "never", threadId: null, link: null } as const;
export const service = {
  instanceId: "bridge-first",
  contractVersion: 1,
  source: "fixture",
  pid: 456,
  address: "127.0.0.1",
  port: 42111,
  startedAt: "2026-12-28T00:00:00Z",
} satisfies BridgeService;

export const contexts = {
  projects: [
    {
      id: "sample-project",
      title: "Sample",
      workspaceRoot: "/sample/repo",
      archivedAt: null,
      deletedAt: null,
    },
  ],
  threads: [
    { threadId: "thread-old", projectId: "sample-project", checkout: "/sample/repo" },
    { threadId: "thread-recent", projectId: "sample-project", checkout: "/sample/repo-worktree" },
    { threadId: "thread-unknown", projectId: "sample-project", checkout: "/sample/unregistered" },
  ],
} satisfies YoyoContexts;

export const bridgeContexts = (instanceId: string): BridgeContexts => ({
  repositories: [
    {
      repositoryId: `${instanceId}-repository`,
      name: "Sample",
      status: "ok",
      checkouts: [
        {
          checkoutId: `${instanceId}-checkout`,
          name: "Sample worktree",
          branch: "topic",
          projects: [{ projectId: "sample-project", title: "Sample" }],
          threads: ["thread-old", "thread-recent"],
        },
      ],
    },
  ],
});

export const catalog = {
  providers: [
    {
      providerInstanceId: "codex",
      displayName: "Codex",
      canRunChildTask: true,
      canRunCrossProviderChildTask: true,
      models: [{ id: "gpt-5.4", label: "GPT-5.4 Codex" }],
    },
  ],
};
