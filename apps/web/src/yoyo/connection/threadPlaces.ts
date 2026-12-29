import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { ThreadPlace } from "../delivery/moduleAccess";
import { sha256Hex } from "../delivery/identity";
import type { RetryTarget } from "../target/target";
import { readContexts } from "./bridgeRoutes";
import type { SessionConnection } from "./sessionConnection";
import type { YoyoLocalState } from "./transport";

/** Where the conversations are now. A read of the start of the connection can be hours old. */
export const makeThreadPlaces = (
  connection: Pick<
    SessionConnection,
    "ready" | "updateView" | "shareContexts" | "sentFolderOf" | "isMoveKnownAt"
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

  /** The digest of the folder in which T3 lets this conversation work. Never the folder itself. */
  const folderOf = Effect.fnUntraced(function* (threadId: string) {
    const { threads } = yield* local.contexts;
    const folder = threads.find((thread) => thread.threadId === threadId)?.checkout ?? null;
    return folder === null ? null : yield* sha256Hex(folder);
  });

  const placeOf = Effect.fnUntraced(function* (threadId: string) {
    const now = yield* contexts;
    if (now === null) return null;
    const checkout = now.repositories
      .flatMap(({ checkouts }) => checkouts)
      .find(({ threads }) => threads.includes(threadId));
    const folder = yield* folderOf(threadId);
    return { checkoutId: checkout?.checkoutId ?? null, folder } satisfies ThreadPlace;
  });

  /**
   * The place of a conversation, and whether this checkout is surely the folder where it works now.
   * The bridge learns of a move later than T3, so its checkout proves something only some time
   * after it was told of this folder.
   */
  const placeAt = Effect.fnUntraced(function* ({
    checkoutId,
    threadId,
  }: Pick<RetryTarget, "checkoutId" | "threadId">) {
    const sentFolder = connection.sentFolderOf(threadId);
    yield* connection.shareContexts;
    const askedAt = yield* Clock.currentTimeMillis;
    const place = yield* placeOf(threadId);
    if (place === null) return null;
    const sent = sentFolder === null ? null : yield* sha256Hex(sentFolder);
    const isCertain =
      place.folder !== null &&
      place.folder === sent &&
      place.checkoutId === checkoutId &&
      connection.isMoveKnownAt(threadId, askedAt);
    return { ...place, isCertain };
  });

  /**
   * The place of a conversation for a click on a retry. `clicked` is the digest of the folder that
   * the page showed, or null if the conversation is not there any more.
   */
  const placeOfClick = Effect.fnUntraced(function* (
    target: Pick<RetryTarget, "checkoutId" | "threadId">,
    shownFolder: string | null,
  ) {
    const place = yield* placeAt(target);
    if (place === null) return null;
    const shown = shownFolder === null ? null : yield* sha256Hex(shownFolder);
    return { ...place, clicked: place.isCertain && place.folder === shown ? shown : null };
  });

  return { placeOf, placeAt, placeOfClick };
};
export type ThreadPlaces = ReturnType<typeof makeThreadPlaces>;
