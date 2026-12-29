import type * as Path from "effect/Path";

import type { CompanionHost } from "./CompanionHost.ts";
import { LAUNCH_AGENT_LABEL } from "./LaunchControl.ts";

const FOLDER_NAME = "Yoyo T3 Companion";

export interface InstalledPaths {
  /** `~/.local/share/yoyo-t3-frontend`. Agents run scripts below it, so it has no space. */
  readonly root: string;
  /** One folder for each installed version, named by the ID of its payload. */
  readonly versions: string;
  /** The generated command that needs no frontend folder. */
  readonly setup: string;
  readonly lock: string;
  /** The bridge copy of the setup by hand. It is never changed. */
  readonly manualBridge: string;
  readonly support: string;
  /** The two files of the setup by hand. */
  readonly manualBundle: string;
  readonly manualConfig: string;
  /** Which endpoint file was written last, and with which key. */
  readonly published: string;
  readonly logs: string;
  readonly log: string;
  readonly plist: string;
  /** Where skills can be, in the order in which they are searched. */
  readonly skillFolders: readonly [agents: string, claude: string];
}

export const installedPaths = (
  host: Pick<CompanionHost["Service"], "home">,
  path: Path.Path,
): InstalledPaths => {
  const root = path.join(host.home, ".local/share/yoyo-t3-frontend");
  const support = path.join(host.home, "Library/Application Support", FOLDER_NAME);
  const logs = path.join(host.home, "Library/Logs", FOLDER_NAME);
  return {
    root,
    versions: path.join(root, "versions"),
    setup: path.join(root, "setup"),
    lock: path.join(root, "setup.lock"),
    manualBridge: path.join(root, "bridge"),
    support,
    manualBundle: path.join(support, "companion.mjs"),
    manualConfig: path.join(support, "config.json"),
    published: path.join(support, "published.json"),
    logs,
    log: path.join(logs, "companion.log"),
    plist: path.join(host.home, "Library/LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
    skillFolders: [path.join(host.home, ".agents/skills"), path.join(host.home, ".claude/skills")],
  };
};
