import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationV2ThreadProjection,
  ProjectId,
  ProviderInstanceId,
  ServerProvider,
  ServerSettings,
} from "@t3tools/contracts";
import type { BridgeCatalog, BridgeRun } from "@t3tools/yoyo-link/bridge";
import type { YoyoContexts } from "@t3tools/yoyo-link/companion";

/**
 * Only projects and threads of this computer, from least to most recently used, and only rows
 * that `YoyoContexts` accepts.
 */
export function buildYoyoContexts(_input: {
  readonly localEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): YoyoContexts {
  return { projects: [], threads: [] };
}

/**
 * The runnable providers of one checkout, by the rules of the server's `providerConstraints`.
 * `checkoutModels` has the models of the checkout's workspace snapshot. An instance that is
 * missing there is left out. Null if nothing can run.
 */
export function buildYoyoCatalog(_input: {
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  /** Every local project that uses the checkout. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly checkoutModels: ReadonlyMap<ProviderInstanceId, ServerProvider["models"]>;
}): BridgeCatalog | null {
  return null;
}

/** The newest 200 runs, by ordinal. */
export function buildYoyoRuns(
  _projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerTurns">,
): ReadonlyArray<BridgeRun> {
  return [];
}

/**
 * The body of `POST /v1/contexts`. It leaves out the oldest runs until the body fits. Null if
 * there is no catalog, or if the body does not fit without any run.
 */
export function encodeYoyoFacts(_input: {
  readonly instanceId: string;
  readonly checkoutId: string;
  readonly threadId: string;
  readonly catalog: BridgeCatalog | null;
  readonly runs: ReadonlyArray<BridgeRun>;
}): string | null {
  return null;
}
