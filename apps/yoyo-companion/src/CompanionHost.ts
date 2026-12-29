import * as NodeOS from "node:os";

import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

/** A launch agent does not get the PATH of the user's shell. */
export const LAUNCH_AGENT_PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

const isProcessRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/** Facts of this machine and of the installed command. Tests replace them with temporary folders. */
export class CompanionHost extends Context.Service<
  CompanionHost,
  {
    readonly platform: NodeJS.Platform;
    readonly home: string;
    readonly uid: number;
    readonly nodePath: string;
    readonly nodeVersion: string;
    /** Stable names of a Node, which a package manager keeps when it replaces the binary. */
    readonly nodeAliases: ReadonlyArray<string>;
    /** This program. Its folder is the payload that `install` copies, or the installed copy. */
    readonly bundlePath: string;
    readonly pid: number;
    readonly isProcessRunning: (pid: number) => boolean;
    /** The value of `T3CODE_HOME`. */
    readonly t3HomeVariable: string | null;
    /** The folders in which the launch agent finds programs. */
    readonly toolFolders: ReadonlyArray<string>;
    /** Its `git` and `python3` only open an installer until the developer tools are there. */
    readonly systemTools: string;
    readonly xcodeSelect: string;
    /** How long `uninstall` waits for the end of a bridge. */
    readonly bridgeEndLimitMs: number;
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
      nodeVersion: process.versions.node,
      nodeAliases: ["/opt/homebrew/bin/node", "/usr/local/bin/node"],
      bundlePath,
      pid: process.pid,
      isProcessRunning,
      t3HomeVariable: process.env.T3CODE_HOME || null,
      toolFolders: LAUNCH_AGENT_PATH.split(":"),
      systemTools: "/usr/bin",
      xcodeSelect: "/usr/bin/xcode-select",
      bridgeEndLimitMs: 45_000,
      shortSocketRoot: "/tmp",
    }),
  );
