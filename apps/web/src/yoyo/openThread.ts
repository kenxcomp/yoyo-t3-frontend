import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { guessThreadLinkRef, threadLinkCandidates } from "@t3tools/shared/threadLinks";
import { getMessages, msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { resolveThreadOpenRoute } from "../lib/sideChatPane";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell, readThreadShells } from "../state/entities";
import { orchestrationEnvironment } from "../state/orchestration";
import { waitForQuerySettled } from "../state/waitForQuerySettled";
import { threadLinkIn } from "./ui/links";

const LOOK_UP_FOR_MS = 10_000;

const TITLE = msg("The conversation can't be opened");
const UNKNOWN_THREAD = msg("T3 Code doesn't know this conversation.");
const NO_ANSWER = msg("The local service did not answer. Try again.");

async function showFailure(description: string): Promise<void> {
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({ type: "error", title: m(TITLE), description: m(description) }),
  );
}

export const showNoConversation = () => showFailure(NO_ANSWER);

/** Threads that were settled long ago are not in the list of the client, but the server has them. */
async function askServer(
  candidates: ReadonlyArray<ScopedThreadRef>,
): Promise<ScopedThreadRef | null> {
  const environmentId = candidates[0]?.environmentId;
  if (environmentId === undefined) return null;
  const known = await waitForQuerySettled({
    registry: appAtomRegistry,
    atom: orchestrationEnvironment.threadLinkMetadata({
      environmentId,
      input: { threadIds: candidates.map(({ threadId }) => threadId) },
    }),
    settle: (value) => value ?? undefined,
    signal: AbortSignal.timeout(LOOK_UP_FOR_MS),
  });
  return candidates.find(({ threadId }) => known?.[threadId] !== undefined) ?? null;
}

/** Opens a conversation as T3 does. `target` is a thread ID of this machine or a T3 link. */
export async function openThread(input: {
  readonly target: string;
  readonly environmentId: EnvironmentId | null;
  readonly navigate: (ref: ScopedThreadRef) => void;
}): Promise<void> {
  const { target, environmentId, navigate } = input;
  if (environmentId === null || target.trim() === "") return showFailure(UNKNOWN_THREAD);
  const link = threadLinkIn(target) ?? { environmentId, threadId: ThreadId.make(target.trim()) };
  const candidates = threadLinkCandidates(link, environmentId);
  const ref =
    candidates.find((candidate) => readThreadShell(candidate) !== null) ??
    (await askServer(candidates)) ??
    guessThreadLinkRef(
      link,
      readThreadShells().map((shell) => ({
        environmentId: shell.environmentId,
        threadId: shell.id,
      })),
    );
  if (ref === null) return showFailure(UNKNOWN_THREAD);
  navigate(resolveThreadOpenRoute(ref, readThreadShell(ref), false));
}
