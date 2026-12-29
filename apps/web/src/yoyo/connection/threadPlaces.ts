import type { BridgeCheckout, BridgeContexts } from "@t3tools/yoyo-link/bridge";
import * as Effect from "effect/Effect";

import type { ThreadPlace } from "../delivery/moduleAccess";
import { sha256Hex } from "../delivery/identity";
import type { RetryTarget } from "../target/target";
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

const hasProject = ({ projects }: BridgeCheckout, id: string) =>
  projects.some(({ projectId }) => projectId === id);

/**
 * Another window can register an older folder at any time, also between the confirmation and the
 * read after it. The bridge gives only the last part of the path of a checkout, so the deepest part
 * of T3's folder with such a name must name the listed checkout and no other one. Without any such
 * part the folder lies behind a link, and the names say nothing.
 */
const isListedByName = (
  { checkout, checkouts }: NonNullable<ReturnType<typeof listingOf>>,
  folder: string,
  rootProjectId: string | null,
) => {
  const parts = folder.split("/").filter((part) => part !== "");
  const deepest = parts.findLastIndex((part) => checkouts.some(({ name }) => name === part));
  if (deepest === -1) return true;
  const named = checkouts.filter(({ name }) => name === parts[deepest]);
  if (named.includes(checkout)) return named.length === 1;
  // The root of a project can lie in a checkout beside a worktree that has its name.
  return (
    rootProjectId !== null &&
    deepest === parts.length - 1 &&
    parts.includes(checkout.name) &&
    hasProject(checkout, rootProjectId) &&
    !named.some((other) => hasProject(other, rootProjectId))
  );
};

/** Where the conversations are now. A read of the start of the connection can be hours old. */
export const makeThreadPlaces = (
  connection: Pick<
    SessionConnection,
    "contexts" | "shareContexts" | "shareAgain" | "provenPlaceOf"
  >,
  local: YoyoLocalState["Service"],
) => {
  /** The folder in which T3 lets this conversation work, and its project if that is its root. */
  const workOf = Effect.fnUntraced(function* (threadId: string) {
    const { projects, threads } = yield* local.contexts;
    const thread = threads.find((candidate) => candidate.threadId === threadId);
    const folder = thread?.checkout ?? null;
    const isRoot = projects.some(
      ({ id, workspaceRoot }) => id === thread?.projectId && workspaceRoot === folder,
    );
    return { folder, rootProjectId: isRoot ? (thread?.projectId ?? null) : null };
  });

  /** What the bridge lists, and then where T3 lets this conversation work. */
  const look = Effect.fnUntraced(function* (threadId: string) {
    const now = yield* connection.contexts;
    if (now === null) return null;
    return { listing: listingOf(now, threadId), ...(yield* workOf(threadId)) };
  });
  /** With the digest of the folder. The folder itself never leaves this module. */
  const toPlace = Effect.fnUntraced(function* ({
    listing,
    folder,
  }: Pick<NonNullable<Effect.Success<ReturnType<typeof look>>>, "listing" | "folder">) {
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
   * The bridge learns of a move later than T3, and another window can register an older folder. So
   * its list proves something only while it still is what it was right after the bridge has
   * confirmed the registration of this folder.
   */
  const placeAt = Effect.fnUntraced(function* ({
    checkoutId,
    threadId,
  }: Pick<RetryTarget, "checkoutId" | "threadId">) {
    yield* connection.shareContexts;
    const proven = yield* connection.provenPlaceOf(threadId);
    const seen = yield* look(threadId);
    if (seen === null) return null;
    const { listing, folder, rootProjectId } = seen;
    const isListedAsProven =
      proven !== null && listing !== null && listing.checkout.checkoutId === proven.checkoutId;
    // Only a new registration can prove the place then, and the next click asks for it.
    if (proven !== null && !isListedAsProven) connection.shareAgain();
    const isProven =
      isListedAsProven &&
      proven.folder === folder &&
      isListedByName(listing, folder, rootProjectId);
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

  /** The digest of the folder that T3 has now. It asks nobody. */
  const folderNow = Effect.fnUntraced(function* (threadId: string) {
    const { folder } = yield* workOf(threadId);
    return folder === null ? null : yield* sha256Hex(folder);
  });

  return { placeOf, placeAt, placeOfClick, folderNow };
};
export type ThreadPlaces = ReturnType<typeof makeThreadPlaces>;
