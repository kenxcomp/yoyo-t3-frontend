import * as NodeOS from "node:os";

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

/** Facts of this machine and of the installed command. Tests replace them with temporary folders. */
export class CompanionHost extends Context.Service<
  CompanionHost,
  {
    readonly platform: NodeJS.Platform;
    readonly home: string;
    readonly uid: number;
    readonly nodePath: string;
    /** The built single file that `install` copies. */
    readonly bundlePath: string;
    /** `/tmp`, where the bridge puts its socket if the usual path is too long. */
    readonly shortSocketRoot: string;
  }
>()("@t3tools/yoyo-companion/CompanionHost") {}

export const layer = (bundlePath: string) =>
  Layer.sync(CompanionHost, () =>
    CompanionHost.of({
      // oxlint-disable-next-line t3code/no-global-process-runtime -- this is the companion's own injected host service.
      platform: process.platform,
      home: NodeOS.homedir(),
      uid: NodeOS.userInfo().uid,
      nodePath: process.execPath,
      bundlePath,
      shortSocketRoot: "/tmp",
    }),
  );
