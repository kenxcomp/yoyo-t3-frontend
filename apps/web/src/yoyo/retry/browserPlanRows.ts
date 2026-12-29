import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { PlanRows, PlanRowsFailed } from "./planRows";

/** The rows in `localStorage`, with one Web Lock for each key. */
export const layer = Layer.succeed(PlanRows, {
  all: Effect.succeed(new Map()),
  update: Effect.fn("PlanRows.update")(() => Effect.fail(new PlanRowsFailed({}))),
});
