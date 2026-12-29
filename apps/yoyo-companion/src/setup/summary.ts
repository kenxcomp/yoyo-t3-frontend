import type { InstallReport, SetupStatus, UninstallReport } from "./Setup.ts";
import { SetupError } from "./SetupError.ts";

/** What the commands print. One line for each entry. */
export const installSummary = ({ yoyo, skillsChanged }: InstallReport): ReadonlyArray<string> => [
  "Yoyo is installed.",
  ...(yoyo.kind === "own"
    ? ["The Yoyo skills of this frontend are used."]
    : [
        `Your own Yoyo in ${yoyo.root} is used. Nothing in it was changed.`,
        ...yoyo.missing.map((plugin) => `It has no ${plugin}. The Yoyo page works without it.`),
      ]),
  ...(skillsChanged
    ? ["Restart your agent sessions in T3 Code so that the Yoyo skills are right."]
    : []),
  "The Yoyo page in T3 Code connects by itself.",
];

export const uninstallSummary = (report: UninstallReport): ReadonlyArray<string> => [
  "Yoyo is removed.",
  ...report.usedVersions.map(
    (folder) =>
      `${folder} is still used by a running program. Run this command again when it has ended.`,
  ),
  ...report.foreignFiles.map((path) => `${path} was not made by this program and is kept.`),
  ...(report.manualBridge === null
    ? []
    : [`The bridge copy in ${report.manualBridge} is kept. Nothing uses it any more.`]),
  "Your Yoyo records and settings in ~/.config/t3-workflow are kept.",
  "If you added Yoyo hooks to a single project, remove them there.",
  "To get the normal interface back, choose View → Restore Bundled Frontend in T3 Code.",
];

const yoyoText = (yoyo: SetupStatus["yoyo"]) => {
  switch (yoyo.kind) {
    case "foreign":
      return `your own in ${yoyo.root}`;
    case "own":
      return "the one of this frontend";
    case "none":
      return "none";
    case "refused":
      return new SetupError({ reason: yoyo.reason, subject: yoyo.folder }).message;
  }
};
const yesOrNo = (value: boolean) => (value ? "yes" : "no");

export const statusSummary = (status: SetupStatus): ReadonlyArray<string> => [
  status.version === null ? "Helper: not installed" : `Helper: version ${status.version}`,
  `Launch agent loaded: ${yesOrNo(status.loaded)}`,
  `Node found: ${yesOrNo(status.nodeFound)}`,
  `Yoyo: ${yoyoText(status.yoyo)}`,
  `Yoyo frontend selected in T3 Code: ${yesOrNo(status.frontendSelected)}`,
  `Frontend folder has the same version: ${
    status.frontendIsSame === null ? "it has no setup program" : yesOrNo(status.frontendIsSame)
  }`,
];
