import type * as Path from "effect/Path";

import type { CompanionHost } from "./CompanionHost.ts";
import { LAUNCH_AGENT_LABEL } from "./LaunchControl.ts";

const FOLDER_NAME = "Yoyo T3 Companion";

export interface InstalledPaths {
  readonly support: string;
  readonly bundle: string;
  readonly config: string;
  /** Which endpoint file was written last, and with which key. */
  readonly published: string;
  readonly logs: string;
  readonly log: string;
  readonly plist: string;
}

export const installedPaths = (
  host: Pick<CompanionHost["Service"], "home">,
  path: Path.Path,
): InstalledPaths => {
  const support = path.join(host.home, "Library/Application Support", FOLDER_NAME);
  const logs = path.join(host.home, "Library/Logs", FOLDER_NAME);
  return {
    support,
    bundle: path.join(support, "companion.mjs"),
    config: path.join(support, "config.json"),
    published: path.join(support, "published.json"),
    logs,
    log: path.join(logs, "companion.log"),
    plist: path.join(host.home, "Library/LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
  };
};
