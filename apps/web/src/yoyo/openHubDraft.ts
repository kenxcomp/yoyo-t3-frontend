import type { ScopedProjectRef } from "@t3tools/contracts";

import type { NewThreadHandler } from "../hooks/useHandleNewThread";

/** Puts the bridge's instruction into the composer of a new conversation. The user sends it. */
export async function openHubDraft(_input: {
  readonly instruction: () => Promise<string>;
  readonly projectRef: ScopedProjectRef;
  readonly startThread: NewThreadHandler;
}): Promise<void> {}
