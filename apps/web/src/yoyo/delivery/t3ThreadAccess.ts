import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeT3Threads } from "./t3Threads";
import { YoyoThreads } from "./threads";

export const layer = Layer.succeed(
  YoyoThreads,
  makeT3Threads({
    environmentId: () => null,
    canOperate: () => false,
    readThread: () => Effect.succeed("unknown"),
    startTurn: () => Effect.void,
  }),
);
