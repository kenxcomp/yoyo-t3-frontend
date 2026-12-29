import type { BridgeCheckout, BridgeContexts } from "@t3tools/yoyo-link/bridge";
import type { CheckoutNames } from "@t3tools/yoyo-link/companion";
import * as Effect from "effect/Effect";

import type { ThreadPlace } from "../delivery/moduleAccess";
import { sha256Hex } from "../delivery/identity";
import type { RetryTarget } from "../target/target";
import type { SessionConnection } from "./sessionConnection";
import type { YoyoLocalState } from "./transport";

/** Whether a click is about the checkout and the folder where the conversation works now. */
type ClickPlace =
  /** `folder` is the digest of the proven one. */
  | { readonly proof: "here"; readonly folder: string }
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
  { repository, checkout, branch }: CheckoutNames,
  threadId: string,
): BridgeCheckout | null => {
  const named = repositories
    .filter(({ name }) => name === repository)
    .flatMap(({ checkouts }) => checkouts.filter(({ name }) => name === checkout));
  const matching =
    named.length > 1
      ? named.filter((listed) => branch !== null && listed.branch === branch)
      : named;
  const [only] = matching;
  return only !== undefined && matching.length === 1 && only.threads.includes(threadId)
    ? only
    : null;
};

/** Where the conversations are now. A read of the start of the connection can be hours old. */
export const makeThreadPlaces = (
  connection: Pick<SessionConnection, "contexts" | "shareContexts" | "shareAgain" | "confirmed">,
  local: YoyoLocalState["Service"],
) => {
  /** The folder in which T3 lets this conversation work. It never leaves this module. */
  const folderOf = Effect.fnUntraced(function* (threadId: string) {
    const { threads } = yield* local.contexts;
    return threads.find((candidate) => candidate.threadId === threadId)?.checkout ?? null;
  });
  /** The digest of the folder that T3 has now. It asks nobody. */
  const folderNow = Effect.fnUntraced(function* (threadId: string) {
    const folder = yield* folderOf(threadId);
    return folder === null ? null : yield* sha256Hex(folder);
  });

  const placeOf = Effect.fnUntraced(function* (threadId: string) {
    const now = yield* connection.contexts;
    if (now === null) return null;
    return {
      checkoutId: listingOf(now, threadId)?.checkoutId ?? null,
      folder: yield* folderNow(threadId),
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
    const folder = yield* folderOf(threadId);
    const known = confirmed?.get(threadId);
    const proven =
      known === undefined || known.checkout === null || known.folder !== folder
        ? null
        : provenCheckout(now, known.checkout, threadId);
    if (proven === null || folder === null) {
      // Only another registration can prove it now. One that is on its way does not need another.
      if (confirmed !== null) connection.shareAgain();
      return { proof: "unknown" };
    }
    const isShown =
      proven.checkoutId === checkoutId && (shownFolder === undefined || shownFolder === folder);
    return isShown ? { proof: "here", folder: yield* sha256Hex(folder) } : { proof: "elsewhere" };
  });

  return { placeOf, placeAt, folderNow };
};
export type ThreadPlaces = ReturnType<typeof makeThreadPlaces>;
