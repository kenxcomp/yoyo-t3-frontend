import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as CompanionHost from "../src/CompanionHost.ts";
import { LaunchControl } from "../src/LaunchControl.ts";
import * as Setup from "../src/setup/Setup.ts";

export const uninstallFromBundle = (bundle: string, args: ReadonlyArray<string>) => {
  if (args.length !== 2 || args[0] !== "uninstall" || args[1] !== "--no-load") {
    throw new Error("The isolated fixture only supports uninstall --no-load");
  }
  const forbidden = Effect.die("The no-load fixture must never call LaunchControl");
  const launch = Layer.succeed(
    LaunchControl,
    LaunchControl.of({
      load: () => forbidden,
      unload: forbidden,
      restart: forbidden,
      isLoaded: forbidden,
    }),
  );
  return Effect.runPromise(
    Setup.Setup.pipe(
      Effect.flatMap((setup) => setup.uninstall({ load: false })),
      Effect.provide(
        Setup.layer.pipe(
          Layer.provide(Layer.mergeAll(CompanionHost.layer(bundle), launch, NodeServices.layer)),
        ),
      ),
    ),
  );
};
