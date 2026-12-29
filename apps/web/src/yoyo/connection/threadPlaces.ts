import type { BridgeContexts } from "@t3tools/yoyo-link/bridge";
import * as Effect from "effect/Effect";

import type { ThreadPlace } from "../delivery/moduleAccess";
import { sha256Hex } from "../delivery/identity";
import type { RetryTarget } from "../target/target";
import { readContexts } from "./bridgeRoutes";
import type { SessionConnection } from "./sessionConnection";
import type { YoyoLocalState } from "./transport";

/**
 * Whether the checkout of a target is the folder where the conversation works now. `unknown` if
 * nothing proves where it works.
 */
type Proof = "here" | "elsewhere" | "unknown";

const listingOf = (contexts: BridgeContexts, threadId: string) => {
  for (const { checkouts } of contexts.repositories) {
    const checkout = checkouts.find(({ threads }) => threads.includes(threadId));
    if (checkout !== undefined) return { checkout, checkouts };
  }
  return null;
};

/**
 * Another window can register an older folder later. The bridge then lists the conversation there,
 * although the repository has a checkout with the name of this folder. Every other difference says
 * nothing, because a project can lie inside its checkout or behind a link.
 */
const isListedForOlderFolder = (
  { checkout, checkouts }: NonNullable<ReturnType<typeof listingOf>>,
  folder: string,
) => {
  const last = folder.split("/").findLast((part) => part !== "");
  return checkout.name !== last && checkouts.some(({ name }) => name === last);
};

/** Where the conversations are now. A read of the start of the connection can be hours old. */
export const makeThreadPlaces = (
  connection: Pick<
    SessionConnection,
    "ready" | "updateView" | "shareContexts" | "registeredFolderOf"
  >,
  local: YoyoLocalState["Service"],
) => {
  /** The contexts of the bridge now, for the page too. Null without an answer. */
  const contexts = Effect.suspend(() => {
    const ready = connection.ready();
    if (ready === null) return Effect.succeed(null);
    return readContexts(ready.bridge).pipe(
      Effect.tap((now) => {
        const shown = connection.ready()?.view.contexts;
        return JSON.stringify(shown) === JSON.stringify(now)
          ? Effect.void
          : connection.updateView(ready.bridge, { contexts: now });
      }),
      Effect.orElseSucceed(() => null),
    );
  });

  /** What the bridge lists, and then the folder in which T3 lets this conversation work. */
  const look = Effect.fnUntraced(function* (threadId: string) {
    const now = yield* contexts;
    if (now === null) return null;
    const { threads } = yield* local.contexts;
    const folder = threads.find((thread) => thread.threadId === threadId)?.checkout ?? null;
    return { listing: listingOf(now, threadId), folder };
  });
  /** With the digest of the folder. The folder itself never leaves this module. */
  const toPlace = Effect.fnUntraced(function* ({
    listing,
    folder,
  }: NonNullable<Effect.Success<ReturnType<typeof look>>>) {
    return {
      checkoutId: listing?.checkout.checkoutId ?? null,
      folder: folder === null ? null : yield* sha256Hex(folder),
    } satisfies ThreadPlace;
  });

  const placeOf = Effect.fnUntraced(function* (threadId: string) {
    const seen = yield* look(threadId);
    return seen === null ? null : yield* toPlace(seen);
  });

  /**
   * The bridge learns of a move later than T3, so its list proves something only after it has
   * confirmed the registration of this folder.
   */
  const placeAt = Effect.fnUntraced(function* ({
    checkoutId,
    threadId,
  }: Pick<RetryTarget, "checkoutId" | "threadId">) {
    yield* connection.shareContexts;
    const registered = yield* connection.registeredFolderOf(threadId);
    const seen = yield* look(threadId);
    if (seen === null) return null;
    const { listing, folder } = seen;
    const isProven =
      registered !== null &&
      registered === folder &&
      listing !== null &&
      !isListedForOlderFolder(listing, registered);
    const isHere = listing?.checkout.checkoutId === checkoutId;
    const proof: Proof = !isProven ? "unknown" : isHere ? "here" : "elsewhere";
    return { ...(yield* toPlace(seen)), proof };
  });

  /**
   * The place of a conversation for a click on a retry. Another folder than the one that the page
   * showed is also `elsewhere`, because the user has not seen it.
   */
  const placeOfClick = Effect.fnUntraced(function* (
    target: Pick<RetryTarget, "checkoutId" | "threadId">,
    shownFolder: string | null,
  ) {
    const place = yield* placeAt(target);
    if (place === null) return null;
    const shown = shownFolder === null ? null : yield* sha256Hex(shownFolder);
    if (place.proof !== "here" || place.folder === shown) return place;
    return { ...place, proof: "elsewhere" satisfies Proof };
  });

  return { placeOf, placeAt, placeOfClick };
};
export type ThreadPlaces = ReturnType<typeof makeThreadPlaces>;
