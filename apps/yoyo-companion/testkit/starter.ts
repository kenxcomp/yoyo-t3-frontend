import type { BridgeService } from "@t3tools/yoyo-link/bridge";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BridgeStarter } from "../src/BridgeStarter.ts";
import { inbox } from "./inbox.ts";

export function controlledStarter(service: () => BridgeService) {
  let gate: Deferred.Deferred<void> | undefined;
  let count = 0;
  const starts = inbox<number>();
  const layer = Layer.succeed(
    BridgeStarter,
    BridgeStarter.of({
      start: Effect.gen(function* () {
        const pending = gate;
        gate = undefined;
        starts.push(++count);
        if (pending) yield* Deferred.await(pending);
        return service();
      }),
    }),
  );
  const hold = Effect.gen(function* () {
    const pending = yield* Deferred.make<void>();
    gate = pending;
    return Deferred.succeed(pending, undefined);
  });
  return { layer, hold, next: starts.take, count: () => count };
}
