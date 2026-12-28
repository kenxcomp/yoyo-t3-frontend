import * as Context from "effect/Context";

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
