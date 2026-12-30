import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isProviderNativeSubagentThread,
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  resolveActiveThreadRun,
  runStopRequested,
} from "@t3tools/client-runtime/state/thread-workflows";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { readEnvironmentScope } from "../../state/session";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { type LocalThread, makeT3Threads, type T3ThreadAccess } from "./t3Threads";
import { YoyoThreads } from "./threads";

const THREAD_LIMIT_MS = 10_000;
/** Longer than the longest pause between two looks, so that polling loads a thread only once. */
const KEEP_THREAD_FOR_MS = 15_000;

const OPEN_RUNS: ReadonlySet<OrchestrationV2Run["status"]> = new Set(
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
);

const localRun = (run: OrchestrationV2Run): LocalThread["runs"][number] => ({
  id: run.id,
  ordinal: run.ordinal,
  userMessageId: run.userMessageId,
  state: !OPEN_RUNS.has(run.status) ? "ended" : run.status === "queued" ? "queued" : "active",
  held: run.status === "queued" && run.queueHeld === true,
  endedAt: run.completedAt === null ? null : DateTime.toEpochMillis(run.completedAt),
});

const localThread = (
  projection: OrchestrationV2ThreadProjection,
  shell: EnvironmentThreadShell | null,
): LocalThread => {
  const { thread, runs, messages } = projection;
  const { approvals, userInputs } = derivePendingThreadRequests(projection);
  const moves = thread.handoff?.state;
  return {
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    available:
      thread.deletedAt === null &&
      thread.archivedAt === null &&
      moves !== "departed" &&
      !isProviderNativeSubagentThread(thread),
    waitsForUser:
      approvals.length > 0 ||
      userInputs.length > 0 ||
      shell?.hasPendingApprovals === true ||
      shell?.hasPendingUserInput === true,
    busy:
      moves === "pending" ||
      moves === "departing" ||
      runs.some(({ status }) => status === "preparing") ||
      runStopRequested(projection, resolveActiveThreadRun(projection)?.id),
    messages: messages.map(({ id, text }) => ({ id, text })),
    runs: runs.map(localRun),
  };
};

const make = (): T3ThreadAccess => {
  const kept = new Map<
    string,
    { readonly release: () => void; readonly timer: ReturnType<typeof setTimeout> }
  >();
  const keep = (key: string, mount: () => () => void) => {
    const known = kept.get(key);
    clearTimeout(known?.timer);
    const release = known?.release ?? mount();
    const timer = setTimeout(() => {
      kept.delete(key);
      release();
    }, KEEP_THREAD_FOR_MS);
    kept.set(key, { release, timer });
  };

  const readThread = async (environmentId: EnvironmentId, threadId: string) => {
    const ref = { environmentId, threadId: ThreadId.make(threadId) };
    const atom = environmentThreadDetails.stateAtom(ref);
    keep(JSON.stringify([environmentId, threadId]), () => appAtomRegistry.mount(atom));
    let found: LocalThread | "unknown" | "not_loaded" = "not_loaded";
    await waitForAtomValue({
      registry: appAtomRegistry,
      atom,
      predicate: ({ status, data, error }) => {
        const shell = readThreadShell(ref);
        if (status === "deleted" || (shell === null && Option.isSome(error))) {
          found = "unknown";
          return true;
        }
        const projection = Option.getOrNull(data);
        if (status !== "live" || projection === null) return false;
        // After a reconnect the detail can still be live from before, but the list is not.
        const latest = shell?.latestRun?.runId;
        if (latest !== undefined && !projection.runs.some(({ id }) => id === latest)) return false;
        found = localThread(projection, shell);
        return true;
      },
      timeoutMs: THREAD_LIMIT_MS,
    });
    return found;
  };

  return {
    environmentId: () => appAtomRegistry.get(localEnvironmentIdAtom),
    canOperate: (environmentId) =>
      appAtomRegistry.get(liveShellEnvironmentIdsAtom).has(environmentId) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
    readThread: (environmentId, threadId) =>
      Effect.promise(() => readThread(environmentId, threadId)),
    startTurn: (target) => threadEnvironment.startTurn.run(appAtomRegistry, target),
  };
};

/** T3's own client state. The composer store has no part in it. */
export const layer = Layer.sync(YoyoThreads, () => makeT3Threads(make()));
