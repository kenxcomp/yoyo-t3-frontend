import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { BRIDGE_BODY_LIMIT_BYTES } from "@t3tools/yoyo-link/bridge";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import {
  buildYoyoCatalog,
  buildYoyoContexts,
  buildYoyoRuns,
  encodeYoyoFacts,
  scannedModels,
} from "./facts";
import { catalog } from "./testkit/fixtures";

const projectId = ProjectId.make("local-primary");
const otherProject = ProjectId.make("local-shared");
const localId = EnvironmentId.make("local");
const remoteId = EnvironmentId.make("remote");

function provider(id: string, overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex",
    enabled: true,
    installed: true,
    availability: "available",
    version: "0.130.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-28T00:00:00.000Z",
    models: [{ slug: "global-only", name: "Global only", isCustom: false, capabilities: {} }],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

it("YR-08 lists only runnable checkout providers and uses checkout-specific models", () => {
  const providers = [
    provider("codex", { auth: { status: "unknown" } }),
    provider("disabled-in-settings"),
    provider("disabled-in-snapshot", { enabled: false }),
    provider("disabled-for-shared-project"),
    provider("signed-out", { auth: { status: "unauthenticated" } }),
    provider("failed", { status: "error" }),
    provider("disabled-status", { status: "disabled" }),
    provider("not-installed", { installed: false }),
    provider("unavailable", { availability: "unavailable" }),
    provider("missing-checkout-snapshot"),
  ];
  const checkoutModels = new Map(
    providers.slice(0, -1).map(({ instanceId }) => [
      instanceId,
      [
        {
          slug: "gpt-5.4",
          name: "GPT-5.4 Codex",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                label: "Effort",
                type: "select" as const,
                options: [
                  { id: "high", label: "High", isDefault: true },
                  { id: "ultrathink", label: "Ultrathink" },
                ],
                promptInjectedValues: ["ultrathink"],
              },
            ],
          },
        },
      ],
    ]),
  );
  const input = {
    providers,
    projectIds: [projectId, otherProject],
    settings: {
      providerInstances: {
        [ProviderInstanceId.make("disabled-in-settings")]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: false,
        },
      },
      projectSettingsOverrides: {
        [otherProject]: {
          providerInstances: {
            [ProviderInstanceId.make("disabled-for-shared-project")]: { enabled: false },
          },
        },
      },
    },
    checkoutModels,
  };
  const [codex] = catalog.providers;
  // The server refuses a role with a level that only works when it is typed into a prompt.
  const options = [{ id: "effort", values: ["high"], default: "high" }];
  expect(buildYoyoCatalog(input)).toEqual({
    providers: [{ ...codex, models: codex!.models.map((model) => ({ ...model, options })) }],
  });
  expect(buildYoyoCatalog({ ...input, checkoutModels: new Map() })).toBeNull();
});

it("YR-08 tells a driver without folder scans from a scan that failed", () => {
  const now = Date.parse("2026-12-28T01:00:00.000Z");
  const scan = {
    cwd: "/checkout",
    checkedAt: "2026-12-28T00:59:00.000Z",
    slashCommands: [],
    skills: [],
  };
  const { checkedAt, models } = provider("opencode");
  const read = (workspaceSnapshots?: ServerProvider["workspaceSnapshots"], at = now) =>
    scannedModels(
      provider("opencode", workspaceSnapshots && { workspaceSnapshots }),
      "/checkout",
      at,
    );
  expect(read()).toEqual({ models: undefined });
  expect(read([scan])).toEqual({ models: undefined });
  expect(read([{ ...scan, models }])).toEqual({ models });
  expect(read([{ ...scan, slashCommandsPending: true }])).toEqual({ models: undefined });
  expect(read([{ ...scan, models, slashCommandsPending: true }])).toEqual({ models });
  expect(read([{ ...scan, modelsPending: true }])).toBeNull();
  expect(read([{ ...scan, models, modelsPending: true }])).toBeNull();
  // Too old, as after a new scan that failed.
  expect(read([{ ...scan, models }], now + 5 * 60_000)).toBeNull();
  // The answer of the server to a failed scan, also just after a check of the provider.
  const standIn = { ...scan, checkedAt, slashCommandsPending: true };
  expect(read([standIn], Date.parse(checkedAt) + 1_000)).toBeNull();
});

it("YR-08 sends only valid local context rows in recency order", () => {
  const project = (
    id: ProjectId,
    environmentId: EnvironmentId,
    workspaceRoot: string,
    day: number,
  ) => ({
    id,
    environmentId,
    workspaceRoot,
    title: id,
    repositoryIdentity: null,
    scripts: [],
    defaultModelSelection: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: `2026-12-${day}T00:00:00Z`,
  });
  const thread = (
    id: string,
    environmentId: EnvironmentId,
    projectId: ProjectId,
    worktreePath: string | null,
    day: number,
  ) => ({
    ...makeThreadFixture({ id: ThreadId.make(id), environmentId, projectId, worktreePath }),
    updatedAt: `2026-12-${day}T00:00:00Z`,
  });
  const remoteProject = ProjectId.make("remote");
  const invalidProject = ProjectId.make("invalid");
  const input = {
    localEnvironmentId: localId,
    projects: [
      project(projectId, localId, "/local/repo", 20),
      project(otherProject, localId, "/local/older", 10),
      project(remoteProject, remoteId, "/remote/repo", 22),
      project(invalidProject, localId, "\n", 22),
    ],
    threads: [
      thread("worktree", localId, projectId, "/local/worktree", 20),
      thread("remote", remoteId, remoteProject, null, 22),
      thread("older", localId, otherProject, null, 10),
      thread("broken", localId, invalidProject, "\n", 22),
    ],
  };
  expect(buildYoyoContexts(input)).toEqual({
    projects: [
      {
        id: otherProject,
        title: otherProject,
        workspaceRoot: "/local/older",
        archivedAt: null,
        deletedAt: null,
      },
      {
        id: projectId,
        title: projectId,
        workspaceRoot: "/local/repo",
        archivedAt: null,
        deletedAt: null,
      },
    ],
    threads: [
      { threadId: "older", projectId: otherProject, checkout: "/local/older" },
      { threadId: "worktree", projectId, checkout: "/local/worktree" },
    ],
  });
  expect(buildYoyoContexts({ ...input, localEnvironmentId: null })).toEqual({
    projects: [],
    threads: [],
  });
});

it("YR-08 selects the newest 200 runs and includes the executed model when known", () => {
  const { thread } = makeThreadProjectionFixture();
  const activeAttemptId = RunAttemptId.make("attempt-205");
  const rootNodeId = NodeId.make("node-205");
  const providerThreadId = ProviderThreadId.make("provider-thread");
  const runs: OrchestrationV2Run[] = Array.from({ length: 205 }, (_, index) => {
    const ordinal = index + 1;
    return {
      id: RunId.make(`run-${ordinal}`),
      threadId: thread.id,
      ordinal,
      providerInstanceId: thread.providerInstanceId,
      modelSelection: thread.modelSelection,
      providerThreadId,
      userMessageId: MessageId.make(`user-${ordinal}`),
      rootNodeId: ordinal === 205 ? rootNodeId : null,
      activeAttemptId: ordinal === 205 ? activeAttemptId : null,
      status: "completed",
      requestedAt: thread.createdAt,
      startedAt: thread.createdAt,
      completedAt: thread.createdAt,
      checkpointId: null,
      contextHandoffId: null,
    };
  });
  const providerTurns: OrchestrationV2ProviderTurn[] = [
    {
      id: ProviderTurnId.make("turn-205"),
      providerThreadId,
      nodeId: rootNodeId,
      runAttemptId: activeAttemptId,
      nativeTurnRef: null,
      ordinal: 1,
      status: "completed",
      startedAt: thread.createdAt,
      completedAt: thread.createdAt,
      model: "gpt-5.4-executed",
    },
  ];
  const recent = buildYoyoRuns({ runs, providerTurns });
  expect(recent.map(({ ordinal }) => ordinal).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 200 }, (_, index) => index + 6),
  );
  expect(recent.find(({ ordinal }) => ordinal === 205)).toEqual({
    runId: "run-205",
    ordinal: 205,
    status: "completed",
    providerInstanceId: "codex",
    model: "gpt-5.4",
    executedModel: "gpt-5.4-executed",
  });
  expect(recent.find(({ ordinal }) => ordinal === 6)).not.toHaveProperty("executedModel");
});

it("YR-08 fits UTF-8 facts to the body limit by removing the oldest runs", () => {
  const runs = Array.from({ length: 10 }, (_, index) => ({
    runId: `run-${index + 1}`,
    ordinal: index + 1,
    status: "completed",
    providerInstanceId: "codex",
    model: "模型".repeat(6_000),
  }));
  const input = {
    instanceId: "instance",
    checkoutId: "checkout",
    threadId: "thread",
    catalog,
    runs,
  };
  const body = encodeYoyoFacts(input);
  expect(typeof body).toBe("string");
  if (body === null) throw new Error("Expected facts to fit after dropping older runs");
  expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(BRIDGE_BODY_LIMIT_BYTES);
  const { runs: sent, ...rest } = JSON.parse(body);
  expect(sent).toHaveLength(7);
  expect(sent).toEqual(expect.arrayContaining(runs.slice(3)));
  expect(rest).toEqual({
    version: 1,
    instanceId: "instance",
    checkoutId: "checkout",
    threadId: "thread",
    catalog,
  });
  const runsOnly = encodeYoyoFacts({ ...input, catalog: null });
  expect(runsOnly).not.toBeNull();
  expect(JSON.parse(runsOnly ?? "null")).toMatchObject({ runs: sent });
  expect(JSON.parse(runsOnly ?? "null")).not.toHaveProperty("catalog");
  expect(encodeYoyoFacts({ ...input, catalog: null, runs: [] })).toBeNull();
  const catalogOnly = encodeYoyoFacts({ ...input, runs: null });
  expect(JSON.parse(catalogOnly ?? "null")).toEqual(rest);
  expect(
    encodeYoyoFacts({
      ...input,
      catalog: {
        providers: [{ ...catalog.providers[0]!, models: [{ id: "模型".repeat(50_000) }] }],
      },
    }),
  ).toBeNull();
});
