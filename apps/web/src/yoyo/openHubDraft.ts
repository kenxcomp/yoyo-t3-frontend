import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { getMessages, msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import type { NewThreadHandler } from "../hooks/useHandleNewThread";

const INSTRUCTION_FAILED = msg("The local service did not answer. Try again.");
const NO_THREAD = msg("T3 Code could not open a new thread.");
const NO_PROJECT = msg("Add a project on this Mac first.");

async function showFailure(description: string): Promise<void> {
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("The hub was not turned on")),
      description: m(description),
    }),
  );
}

export const showMissingProject = () => showFailure(NO_PROJECT);

/**
 * Puts the bridge's instruction into the composer of a new conversation. The user sends it. The
 * new-thread handler never writes over a draft that the user began.
 */
export async function openHubDraft(input: {
  readonly instruction: () => Promise<string>;
  readonly projectRef: ScopedProjectRef;
  readonly startThread: NewThreadHandler;
}): Promise<void> {
  const prompt = await input.instruction().catch(() => null);
  if (prompt === null) return showFailure(INSTRUCTION_FAILED);
  const failed = await input
    .startThread(input.projectRef, { prompt })
    .then(() => false)
    .catch(() => true);
  if (failed) await showFailure(NO_THREAD);
}
