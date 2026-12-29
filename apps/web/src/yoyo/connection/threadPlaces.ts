import * as Effect from "effect/Effect";

import type { ThreadPlace } from "../delivery/moduleAccess";
import { sha256Hex } from "../delivery/identity";
import { readContexts } from "./bridgeRoutes";
import type { SessionConnection } from "./sessionConnection";
import type { YoyoLocalState } from "./transport";

/** Where the conversations are now. A read of the start of the connection can be hours old. */
export const makeThreadPlaces = (
  connection: Pick<SessionConnection, "ready" | "updateView">,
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

  return {
    folderOf,
    placeOf: Effect.fnUntraced(function* (threadId: string) {
      const now = yield* contexts;
      if (now === null) return null;
      const checkout = now.repositories
        .flatMap(({ checkouts }) => checkouts)
        .find(({ threads }) => threads.includes(threadId));
      const folder = yield* folderOf(threadId);
      return { checkoutId: checkout?.checkoutId ?? null, folder } satisfies ThreadPlace;
    }),
  };
};
export type ThreadPlaces = ReturnType<typeof makeThreadPlaces>;
