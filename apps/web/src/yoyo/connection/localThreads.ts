import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isProviderNativeSubagentThread,
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2RunStatus,
} from "@t3tools/contracts/orchestrationV2";
import { isRetryInstruction } from "@t3tools/yoyo-link/retry";
import * as Atom from "effect/reactivity/Atom";

import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import type { LocalRound } from "../retry/retryView";
import type { LocalThread } from "../target/target";
import { threadCheckout, threadUsedAt } from "./facts";
import { localThreadAtom } from "./localState";

const OPEN_RUNS: ReadonlySet<OrchestrationV2RunStatus> = new Set(
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
);

/** Whether the conversation has an active or queued run. */
export const isThreadWorking = (
  thread: Pick<EnvironmentThreadShell, "runtime" | "latestRun">,
): boolean => {
  const latest = thread.latestRun?.status;
  return threadRuntimeIsActive(thread.runtime) || (latest !== undefined && OPEN_RUNS.has(latest));
};

const isSameRow = <Row extends object>(left: Row, right: Row) =>
  (Object.keys(left) as Array<keyof Row>).every((name) => left[name] === right[name]);

/** The conversations of this machine. A streamed token changes no field of a row. */
export const localThreadsAtom = Atom.make((get): ReadonlyArray<LocalThread> => {
  const environmentId = get(localEnvironmentIdAtom);
  if (environmentId === null) return [];
  const projects = new Map(
    get(environmentProjects.projectsAtom)
      .filter((project) => project.environmentId === environmentId)
      .map((project) => [project.id, project]),
  );
  return get(environmentThreadShells.threadShellsAtom)
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.deletedAt === null &&
        !isProviderNativeSubagentThread(thread.source),
    )
    .map((thread) => ({
      threadId: thread.id,
      title: thread.title,
      folder: threadCheckout(thread, projects.get(thread.projectId)),
      usedAt: threadUsedAt(thread),
      isArchived: thread.archivedAt !== null,
      isWorking: isThreadWorking(thread),
    }));
}).pipe(
  Atom.withEquality<ReadonlyArray<LocalThread>>(
    (left, right) =>
      left.length === right.length && left.every((row, index) => isSameRow(row, right[index]!)),
  ),
  Atom.withLabel("yoyo-local-threads"),
);

/** They only point at something that the text names, so nothing is lost without them. */
const NAMED_IN_TEXT: ReadonlySet<string> = new Set(["mention", "skill", "thread", "environment"]);

const roundOf = (message: OrchestrationV2ConversationMessage): LocalRound => ({
  // The stored text of a guest has a header for the agent. The conversation shows this one.
  text: message.context?.guest?.text ?? message.text,
  hasAttachments:
    message.attachments.length > 0 ||
    (message.context?.records ?? []).some(({ kind }) => !NAMED_IN_TEXT.has(kind)),
});

/** A round that T3 or the retry page has started by itself has no request of the user. */
const isRequest = (message: OrchestrationV2ConversationMessage) =>
  message.role === "user" &&
  message.notification === undefined &&
  message.delegatedCompletion === undefined &&
  !isRetryInstruction(message.text);

const NO_ROUNDS: ReadonlyMap<string, LocalRound> = new Map();
export const NO_ROUNDS_ATOM = Atom.make(NO_ROUNDS).pipe(Atom.withLabel("yoyo-local-rounds:none"));

/** The completed rounds of one conversation. Its atom already holds through streamed text. */
export const localRoundsAtom = Atom.family((threadId: string) =>
  Atom.make((get): ReadonlyMap<string, LocalRound> => {
    const environmentId = get(localEnvironmentIdAtom);
    if (environmentId === null) return NO_ROUNDS;
    const projection = get(localThreadAtom(environmentId, threadId))?.projection;
    if (projection === undefined) return NO_ROUNDS;
    const requests = new Map(
      projection.messages.filter(isRequest).map((message) => [message.id, message]),
    );
    return new Map(
      projection.runs.flatMap((run) => {
        const message = run.status === "completed" ? requests.get(run.userMessageId) : undefined;
        return message === undefined ? [] : [[run.id, roundOf(message)]];
      }),
    );
  }).pipe(
    Atom.withEquality<ReadonlyMap<string, LocalRound>>(
      (left, right) =>
        left.size === right.size &&
        [...left].every(([runId, round]) => {
          const other = right.get(runId);
          return other !== undefined && isSameRow(round, other);
        }),
    ),
    Atom.withLabel(`yoyo-local-rounds:${threadId}`),
  ),
);
