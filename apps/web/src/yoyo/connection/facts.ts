import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  latestProviderTurnForAttempt,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isProviderAvailable,
  isProviderWorkspaceSnapshotCurrent,
  type ServerProvider,
} from "@t3tools/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import {
  getProviderOptionCurrentValue,
  selectableProviderOptionChoices,
} from "@t3tools/shared/model";
import {
  BRIDGE_BODY_LIMIT_BYTES,
  BRIDGE_CONTRACT_VERSION,
  BRIDGE_RUNS_LIMIT,
  type BridgeCatalog,
  type BridgeRun,
} from "@t3tools/yoyo-link/bridge";
import {
  COMPANION_LIMITS,
  ContextProject,
  ContextThread,
  type YoyoContexts,
} from "@t3tools/yoyo-link/companion";
import * as Schema from "effect/Schema";

import { jsonBytes, oldestRowsOver } from "./jsonSize";

const isContextProject = Schema.is(ContextProject);
const isContextThread = Schema.is(ContextThread);
const TITLE_LIMIT = 1000;

/** The agent's own activity does not count, so a running thread does not change the order. */
export const threadUsedAt = (thread: EnvironmentThreadShell) =>
  Date.parse(thread.latestUserMessageAt ?? thread.updatedAt);

/** The folder in which a thread works. Null without a worktree and without its project. */
export const threadCheckout = (
  thread: Pick<EnvironmentThreadShell, "worktreePath">,
  project: Pick<EnvironmentProject, "workspaceRoot"> | undefined,
): string | null => thread.worktreePath ?? project?.workspaceRoot ?? null;

/**
 * Only projects and threads of this computer, from least to most recently used, and only rows
 * that `YoyoContexts` accepts.
 */
export function buildYoyoContexts(input: {
  readonly localEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): YoyoContexts {
  if (input.localEnvironmentId === null) return { projects: [], threads: [] };
  const localProjects = input.projects.filter(
    (project) => project.environmentId === input.localEnvironmentId,
  );
  const localThreads = input.threads.filter(
    (thread) => thread.environmentId === input.localEnvironmentId && thread.deletedAt === null,
  );
  const projectsById = new Map(localProjects.map((project) => [project.id, project]));
  const projectUsedAt = new Map(
    localProjects.map((project) => [project.id, Date.parse(project.updatedAt)]),
  );
  for (const thread of localThreads) {
    const known = projectUsedAt.get(thread.projectId);
    if (known !== undefined) {
      projectUsedAt.set(thread.projectId, Math.max(known, threadUsedAt(thread)));
    }
  }
  const projects = localProjects
    .filter((project) => project.archivedAt == null)
    .toSorted((left, right) => projectUsedAt.get(left.id)! - projectUsedAt.get(right.id)!)
    .map((project) => ({
      id: project.id,
      title: project.title.slice(0, TITLE_LIMIT),
      workspaceRoot: project.workspaceRoot,
      archivedAt: null,
      deletedAt: null,
    }))
    .filter(isContextProject);
  const threads = localThreads
    .toSorted((left, right) => threadUsedAt(left) - threadUsedAt(right))
    .flatMap((thread) => {
      const project = projectsById.get(thread.projectId);
      const row = {
        threadId: thread.id,
        projectId: thread.projectId,
        checkout: threadCheckout(thread, project),
      };
      return isContextThread(row) ? [row] : [];
    });
  return {
    projects: projects.slice(-COMPANION_LIMITS.projects),
    threads: threads.slice(-COMPANION_LIMITS.threads),
  };
}

/** The rules of `providerConstraints` in the server's OrchestratorMcpService. */
const isRunnable = (provider: ServerProvider) =>
  isProviderAvailable(provider) &&
  provider.enabled &&
  provider.installed &&
  provider.status !== "error" &&
  provider.status !== "disabled" &&
  provider.auth.status !== "unauthenticated";

type CatalogModel = BridgeCatalog["providers"][number]["models"][number];

/** The options of `capabilityModelOption` in the server's OrchestratorMcpService: Yoyo checks saved roles against them. */
const catalogModel = (model: ServerProvider["models"][number]): CatalogModel => {
  const options = (model.capabilities?.optionDescriptors ?? []).map((descriptor) => {
    const value = getProviderOptionCurrentValue(descriptor);
    return {
      id: descriptor.id,
      values:
        descriptor.type === "boolean"
          ? [false, true]
          : selectableProviderOptionChoices(descriptor).map((choice) => choice.id),
      ...(value === undefined ? {} : { default: value }),
    };
  });
  return {
    id: model.slug,
    ...(model.name.toLowerCase() === model.slug.toLowerCase() ? {} : { label: model.name }),
    ...(options.length === 0 ? {} : { options }),
  };
};

/** The providers that can run in every one of the projects. */
export const runnableProviders = (input: {
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly providers: ReadonlyArray<ServerProvider>;
}): ReadonlyArray<ServerProvider> =>
  input.projectIds.length === 0
    ? []
    : input.providers.filter(
        (provider) =>
          isRunnable(provider) &&
          input.projectIds.every((projectId) =>
            resolveProjectProviderInstanceEnabled(input.settings, projectId, provider.instanceId),
          ),
      );

/**
 * What a scan of the checkout says about the models. Null if it failed or if it is too old: a
 * pending snapshot keeps the models of an older scan, and those can be gone. Not every driver scans
 * folders. Then there is no snapshot, and the machine's models are valid.
 */
export const scannedModels = (
  provider: ServerProvider | undefined,
  cwd: string,
  nowMs: number,
): { readonly models: ServerProvider["models"] | undefined } | null => {
  if (provider === undefined) return null;
  const snapshot = provider.workspaceSnapshots?.find((candidate) => candidate.cwd === cwd);
  if (snapshot === undefined) return { models: undefined };
  // The server answers a failed scan with the machine's lists, dated like the provider itself.
  const isStandIn =
    snapshot.models === undefined &&
    snapshot.slashCommandsPending === true &&
    snapshot.checkedAt === provider.checkedAt;
  const isUsable =
    !isStandIn &&
    snapshot.modelsPending !== true &&
    isProviderWorkspaceSnapshotCurrent(snapshot, nowMs);
  return isUsable ? { models: snapshot.models } : null;
};

/**
 * The runnable providers of one checkout, by the rules of the server's `providerConstraints`.
 * `checkoutModels` has the models of the checkout's workspace snapshot. An instance that is
 * missing there is left out. Null if nothing can run.
 */
export function buildYoyoCatalog(input: {
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  /** Every local project that uses the checkout. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly checkoutModels: ReadonlyMap<ProviderInstanceId, ServerProvider["models"]>;
}): BridgeCatalog | null {
  const providers = runnableProviders(input).flatMap((provider) => {
    const models = input.checkoutModels.get(provider.instanceId) ?? [];
    if (models.length === 0) return [];
    return [
      {
        providerInstanceId: provider.instanceId,
        displayName: provider.displayName ?? null,
        canRunChildTask: true,
        canRunCrossProviderChildTask: true,
        models: models.map(catalogModel),
      },
    ];
  });
  return providers.length === 0 ? null : { providers };
}

const newestFirst = <Run extends { readonly ordinal: number }>(runs: ReadonlyArray<Run>) =>
  runs.toSorted((left, right) => right.ordinal - left.ordinal);

/** The newest 200 runs, by ordinal. */
export function buildYoyoRuns(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerTurns">,
): ReadonlyArray<BridgeRun> {
  return newestFirst(projection.runs)
    .slice(0, BRIDGE_RUNS_LIMIT)
    .map((run) => {
      const executedModel = latestProviderTurnForAttempt(
        projection.providerTurns,
        run.activeAttemptId,
      )?.model;
      return {
        runId: run.id,
        ordinal: run.ordinal,
        status: run.status,
        providerInstanceId: run.modelSelection.instanceId,
        model: run.modelSelection.model,
        ...(executedModel == null ? {} : { executedModel }),
      };
    });
}

/**
 * The body of `POST /v1/contexts`. It leaves out the oldest runs until the body fits. Null if
 * there is neither a catalog nor a run, or if the body does not fit without any run.
 */
export function encodeYoyoFacts(input: {
  readonly instanceId: string;
  readonly checkoutId: string;
  readonly threadId: string;
  readonly catalog: BridgeCatalog | null;
  /** Null if they are not known. */
  readonly runs: ReadonlyArray<BridgeRun> | null;
}): string | null {
  const { instanceId, checkoutId, threadId, catalog } = input;
  const known = input.runs ?? [];
  if (catalog === null && known.length === 0) return null;
  const body = (runs: ReadonlyArray<BridgeRun>) => ({
    version: BRIDGE_CONTRACT_VERSION,
    instanceId,
    checkoutId,
    threadId,
    ...(catalog === null ? {} : { catalog }),
    ...(input.runs === null ? {} : { runs }),
  });
  const oldestFirst = newestFirst(known).slice(0, BRIDGE_RUNS_LIMIT).toReversed();
  const excess = jsonBytes(body(oldestFirst)) - BRIDGE_BODY_LIMIT_BYTES;
  const fitting = body(oldestFirst.slice(oldestRowsOver(oldestFirst, excess)).toReversed());
  return jsonBytes(fitting) > BRIDGE_BODY_LIMIT_BYTES ? null : JSON.stringify(fitting);
}
