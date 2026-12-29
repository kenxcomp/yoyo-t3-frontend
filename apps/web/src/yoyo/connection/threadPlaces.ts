import type { BridgeCheckout, BridgeContexts } from "@t3tools/yoyo-link/bridge";
import type { CheckoutNames, ContextThread } from "@t3tools/yoyo-link/companion";
import * as Effect from "effect/Effect";

import type { ThreadPlace } from "../delivery/moduleAccess";
import { sha256Hex } from "../delivery/identity";
import type { RetryTarget } from "../target/target";
import type { SessionConnection } from "./sessionConnection";
import type { YoyoLocalState } from "./transport";

/** Whether a click is about the checkout and the folder where the conversation works now. */
type ClickPlace =
  | {
      readonly proof: "here";
      /** The digest of the proven folder. */
      readonly folder: string;
      /** Whether T3 still has exactly that folder. Nothing slow may stand between it and a request. */
      readonly isStillHere: Effect.Effect<boolean>;
    }
  /** It surely works in another one than the page has shown. */
  | { readonly proof: "elsewhere" }
  /** Nothing proves where it works. */
  | { readonly proof: "unknown" };

const listingOf = ({ repositories }: BridgeContexts, threadId: string) =>
  repositories
    .flatMap(({ checkouts }) => checkouts)
    .find(({ threads }) => threads.includes(threadId)) ?? null;

/**
 * The listed checkout that the companion has named, if the conversation stands in it. Another
 * window can have registered an older folder since then, and then it stands in another one.
 */
const provenCheckout = (
  { repositories }: BridgeContexts,
  { repository, checkout }: CheckoutNames,
  { threadId, projectId }: ContextThread,
): BridgeCheckout | null => {
  const matching = repositories
    .filter(({ name }) => name === repository)
    .map(({ checkouts }) => ({
      named: checkouts.filter(({ name }) => name === checkout),
      hasProject: checkouts.some(({ projects }) =>
        projects.some((project) => project.projectId === projectId),
      ),
    }))
    .filter(({ named }) => named.length > 0);
  // The bridge puts a project only in the repository of its own root and of its conversations, so it
  // tells clones apart. Nothing does that for worktrees, because a branch can move between them.
  const own = matching.length > 1 ? matching.filter(({ hasProject }) => hasProject) : matching;
  const [only, ...others] = own.flatMap(({ named }) => named);
  return only !== undefined && others.length === 0 && only.threads.includes(threadId) ? only : null;
};

/** Where the conversations are now. A read of the start of the connection can be hours old. */
export const makeThreadPlaces = (
  connection: Pick<SessionConnection, "contexts" | "shareContexts" | "shareAgain" | "confirmed">,
  local: YoyoLocalState["Service"],
) => {
  /** What T3 has now. The folder in which the conversation works never leaves this module. */
  const threadOf = (threadId: string) =>
    Effect.map(
      local.contexts,
      ({ threads }) => threads.find((candidate) => candidate.threadId === threadId) ?? null,
    );

  const placeOf = Effect.fnUntraced(function* (threadId: string) {
    const now = yield* connection.contexts;
    if (now === null) return null;
    const thread = yield* threadOf(threadId);
    return {
      checkoutId: listingOf(now, threadId)?.checkoutId ?? null,
      folder: thread === null ? null : yield* sha256Hex(thread.checkout),
    } satisfies ThreadPlace;
  });

  /**
   * The place of a conversation for one click. The folder in T3, the one that the bridge has
   * confirmed and the checkout in a list from after that must be the same. A click that has shown a
   * folder is also about that one. Null without an answer of the bridge.
   */
  const placeAt = Effect.fnUntraced(function* (
    { checkoutId, threadId }: Pick<RetryTarget, "checkoutId" | "threadId">,
    shownFolder?: string | null,
  ): Effect.fn.Return<ClickPlace | null> {
    yield* connection.shareContexts;
    const confirmed = yield* connection.confirmed;
    const now = yield* connection.contexts;
    if (now === null) return null;
    const thread = yield* threadOf(threadId);
    const known = confirmed?.get(threadId);
    const proven =
      thread === null || !known?.checkout || known.folder !== thread.checkout
        ? null
        : provenCheckout(now, known.checkout, thread);
    if (proven === null || thread === null) {
      // Only another registration can prove it now. One that is on its way does not need another.
      if (confirmed !== null) connection.shareAgain();
      return { proof: "unknown" };
    }
    const folder = thread.checkout;
    const isShown =
      proven.checkoutId === checkoutId && (shownFolder === undefined || shownFolder === folder);
    if (!isShown) return { proof: "elsewhere" };
    return {
      proof: "here",
      folder: yield* sha256Hex(folder),
      isStillHere: Effect.map(threadOf(threadId), (latest) => latest?.checkout === folder),
    };
  });

  return { placeOf, placeAt };
};
export type ThreadPlaces = ReturnType<typeof makeThreadPlaces>;
