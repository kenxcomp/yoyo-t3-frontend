import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AttemptStore, AttemptStoreFailed } from "./attempts";

/** `localStorage` under a Web Lock for each key. */
export const layer = Layer.succeed(AttemptStore, {
  all: Effect.fail(new AttemptStoreFailed({})),
  update: Effect.fn("AttemptStore.update")(() => Effect.fail(new AttemptStoreFailed({}))),
  remove: Effect.fn("AttemptStore.remove")(() => Effect.fail(new AttemptStoreFailed({}))),
});
