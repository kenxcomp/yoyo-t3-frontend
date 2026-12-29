import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { CONFIG_FILE_NAME, readSettingsAt } from "../CompanionConfig.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { installedPaths } from "../installedPaths.ts";

/** The T3 home of the installed version, else of the setup by hand, else the one of T3 itself. */
export const configuredT3Home = Effect.fn("Setup.t3Home")(function* (version: string | null) {
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const paths = installedPaths(host, path);
  for (const file of [
    ...(version === null ? [] : [path.join(paths.versions, version, CONFIG_FILE_NAME)]),
    paths.manualConfig,
  ]) {
    const settings = yield* readSettingsAt(file).pipe(Effect.orElseSucceed(() => null));
    if (settings !== null) return path.resolve(settings.t3Home);
  }
  return path.resolve(host.t3HomeVariable ?? path.join(host.home, ".t3"));
});
