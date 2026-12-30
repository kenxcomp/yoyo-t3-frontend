import type { BridgeCheckout } from "@t3tools/yoyo-link/bridge";
import type { YoyoContexts } from "@t3tools/yoyo-link/companion";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { getLocale } from "gt-react";

import { appAtomRegistry, subscribeAtomChanges } from "../../rpc/atomRegistry";
import { readProjects, readThreadShells } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import {
  buildYoyoCatalog,
  buildYoyoContexts,
  buildYoyoRuns,
  runnableProviders,
  scannedModels,
  threadCheckout,
} from "./facts";
import { YoyoLocalState } from "./transport";

/** The bridge runs Git for every row, so changes are collected for a moment. */
const COLLECT_CHANGES_FOR = "2 seconds";
const SNAPSHOT_LIMIT = "20 seconds";
const THREAD_LIMIT_MS = 10_000;

const readContexts = Effect.sync(() =>
  buildYoyoContexts({
    localEnvironmentId: appAtomRegistry.get(localEnvironmentIdAtom),
    projects: readProjects(),
    threads: readThreadShells(),
  }),
);

/** The rows without their order, which changes with every message of the user. */
const rowsOf = ({ projects, threads }: YoyoContexts) =>
  [...projects, ...threads]
    .map((row) => JSON.stringify(row))
    .toSorted()
    .join("\n");

const contextChanges = Stream.callback<void>(
  (queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const notify = () => {
          Queue.offerUnsafe(queue, undefined);
        };
        return [
          subscribeAtomChanges(localEnvironmentIdAtom, notify),
          subscribeAtomChanges(environmentProjects.projectsAtom, notify),
          subscribeAtomChanges(environmentThreadShells.threadShellsAtom, notify),
        ];
      }),
      (unsubscribes) =>
        Effect.sync(() => {
          for (const unsubscribe of unsubscribes) unsubscribe();
        }),
    ),
  { bufferSize: 1, strategy: "sliding" },
).pipe(
  Stream.mapEffect(() =>
    Effect.sleep(COLLECT_CHANGES_FOR).pipe(Effect.andThen(readContexts), Effect.map(rowsOf)),
  ),
  Stream.changes,
  Stream.map(() => undefined),
);

/** The thread whose runs the bridge asks for. Mounting it keeps its projection loaded. */
export const localThreadAtom = (environmentId: EnvironmentId, threadId: string) =>
  environmentThreadDetails.quietThreadAtom({ environmentId, threadId: ThreadId.make(threadId) });

/** Null if T3 has not loaded the conversation in time. An empty list says that it has no run. */
const readRuns = Effect.fnUntraced(function* (environmentId: EnvironmentId, threadId: string) {
  return yield* Effect.promise(async () => {
    let runs: ReturnType<typeof buildYoyoRuns> | null = null;
    await waitForAtomValue({
      registry: appAtomRegistry,
      atom: localThreadAtom(environmentId, threadId),
      predicate: (thread) => {
        if (thread === null) return false;
        runs = buildYoyoRuns(thread.projection);
        return true;
      },
      timeoutMs: THREAD_LIMIT_MS,
    });
    return runs;
  });
});

class SnapshotKey extends Data.Class<{
  readonly environmentId: EnvironmentId;
  readonly instanceId: string;
  readonly cwd: string;
}> {}

/** Asks the server for the workspace snapshot, as the composer does. Null if that fails. */
const readWorkspaceModels = ({ environmentId, instanceId, cwd }: SnapshotKey) =>
  serverEnvironment.refreshProviders
    .run(appAtomRegistry, {
      environmentId,
      input: { instanceId: ProviderInstanceId.make(instanceId), cwd },
    })
    .pipe(
      Effect.timeout(SNAPSHOT_LIMIT),
      Effect.zipWith(Clock.currentTimeMillis, ({ providers }, now) =>
        scannedModels(
          providers.find((candidate) => candidate.instanceId === instanceId),
          cwd,
          now,
        ),
      ),
      Effect.catchCause(() => Effect.succeed(null)),
    );

const make = Effect.gen(function* () {
  // Runs are published more often than a catalog can change, so its scans are kept in between.
  const workspaceModels = yield* Cache.makeWith(readWorkspaceModels, {
    capacity: 64,
    timeToLive: (exit) =>
      Exit.isSuccess(exit) && exit.value !== null ? "4 minutes" : "10 seconds",
  });

  const readCatalog = Effect.fnUntraced(function* (
    environmentId: EnvironmentId,
    checkout: BridgeCheckout,
    threadId: string,
  ) {
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const projects = readProjects().filter((project) => project.environmentId === environmentId);
    // Only the folder of a registered thread is surely this checkout. The bridge never names it.
    const known = readThreadShells().filter(
      (thread) => thread.environmentId === environmentId && checkout.threads.includes(thread.id),
    );
    const thread = known.find((candidate) => candidate.id === threadId) ?? known.at(0);
    if (config === undefined || thread === undefined) return null;
    const cwd = threadCheckout(
      thread,
      projects.find((project) => project.id === thread.projectId),
    );
    if (cwd === null) return null;
    const used = new Set<string>([
      ...checkout.projects.map(({ projectId }) => projectId),
      ...known.map(({ projectId }) => projectId),
    ]);
    const input = {
      settings: config.settings,
      projectIds: projects.filter(({ id }) => used.has(id)).map(({ id }) => id),
      providers: config.providers,
    };
    const found = yield* Effect.forEach(
      runnableProviders(input),
      ({ instanceId, models }) =>
        Cache.get(workspaceModels, new SnapshotKey({ environmentId, instanceId, cwd })).pipe(
          Effect.map((snapshot) =>
            snapshot === null ? [] : [[instanceId, snapshot.models ?? models] as const],
          ),
        ),
      { concurrency: 4 },
    );
    return buildYoyoCatalog({ ...input, checkoutModels: new Map(found.flat()) });
  });

  return YoyoLocalState.of({
    locale: Effect.sync(() => (getLocale().startsWith("zh") ? "zh-CN" : "en")),
    contexts: readContexts,
    contextChanges,
    facts: Effect.fnUntraced(function* ({ checkout, threadId }) {
      const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
      if (environmentId === null) return { catalog: null, runs: null };
      return yield* Effect.all(
        {
          catalog: readCatalog(environmentId, checkout, threadId),
          runs: readRuns(environmentId, threadId),
        },
        { concurrency: 2 },
      );
    }),
  });
});

export const layer = Layer.effect(YoyoLocalState, make);
