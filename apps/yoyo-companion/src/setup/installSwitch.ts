import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  CONFIG_FILE_NAME,
  type CompanionSettings,
  encodeSettings,
  OWN_SETTINGS,
} from "../CompanionConfig.ts";
import { CompanionHost } from "../CompanionHost.ts";
import {
  entryAt,
  type OwnershipProof,
  PRIVATE_FILE,
  readOwnFile,
  removeOurs,
  replaceOurs,
  SMALL_FILE,
} from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { renderLaunchAgent } from "../launchAgent.ts";
import { LaunchControl } from "../LaunchControl.ts";
import { onPath } from "./onPath.ts";
import { OWN_SETUP_FILE, renderSetupFile } from "./ownership.ts";
import { BUNDLE_FILE_NAME } from "./payload.ts";
import { SetupError } from "./SetupError.ts";
import { type SkillFolder, skillFolders } from "./skillFolders.ts";
import {
  installLinks,
  type OwnLinks,
  ownLinksIn,
  removeOwnLinks,
  removeUnfinishedLinks,
  restoreLinks,
} from "./SkillLinks.ts";

const SETUP_FILE_MODE = 0o755;

type Services = CompanionHost | FileSystem.FileSystem | Path.Path;
/**
 * How to put back what was replaced, in the order of the changes. A step that can't be put back must
 * not keep the others from it.
 */
type Undo = Array<Effect.Effect<void, never, Services | LaunchControl>>;

const hangUp = () => {};
/**
 * `runMain` turns SIGINT and SIGTERM into an interruption, which waits for the end of the region.
 * SIGHUP of a closed terminal would end the process at once.
 */
export const withoutInterruption = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => process.on("SIGHUP", hangUp)),
    () => effect,
    () => Effect.sync(() => process.off("SIGHUP", hangUp)),
  ).pipe(Effect.uninterruptible);

const makeFolder = Effect.fnUntraced(function* (folder: string, undo: Undo) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const missing: Array<string> = [];
  for (let at = folder; (yield* entryAt(at)) === null; at = path.dirname(at)) missing.push(at);
  for (const at of missing.toReversed()) {
    undo.push(fileSystem.remove(at).pipe(Effect.ignore));
    yield* fileSystem.makeDirectory(at);
  }
});

const replaceFile = Effect.fnUntraced(function* (
  input: {
    readonly at: string;
    readonly text: string;
    readonly mode: number;
    readonly proof: OwnershipProof;
  },
  undo: Undo,
) {
  const { at, text, mode, proof } = input;
  const before = yield* readOwnFile(at, SMALL_FILE);
  const entry = yield* entryAt(at);
  const beforeMode = entry === null ? mode : entry.mode & 0o777;
  if (before === text && beforeMode === mode) return;
  const restore =
    before === null ? removeOurs(at, proof) : replaceOurs(at, before, beforeMode, proof);
  undo.push(restore.pipe(Effect.ignore));
  yield* replaceOurs(at, text, mode, proof);
});

const hasChanged = (before: OwnLinks, after: OwnLinks) =>
  before.size !== after.size || [...before].some(([name, text]) => after.get(name) !== text);

/** Moves our skills to this version, or takes them away for the Yoyo of the user. */
const switchSkills = Effect.fn("InstallSwitch.skills")(function* (
  versionFolder: string,
  useOwnYoyo: boolean,
  undo: Undo,
) {
  let changed = false;
  const switchFolder = Effect.fnUntraced(function* (folder: SkillFolder) {
    yield* removeUnfinishedLinks(folder);
    const before = yield* ownLinksIn(folder);
    if (useOwnYoyo && folder.isTarget) yield* makeFolder(folder.real, undo);
    undo.push(restoreLinks(folder, before).pipe(Effect.ignore));
    if (!useOwnYoyo) yield* removeOwnLinks(folder);
    else if (folder.isTarget) yield* installLinks(versionFolder, folder);
    changed ||= hasChanged(before, yield* ownLinksIn(folder));
  });
  for (const folder of yield* skillFolders()) yield* onPath(folder.path, switchFolder(folder));
  return changed;
});

export interface SwitchInput {
  readonly version: string;
  readonly useOwnYoyo: boolean;
  readonly settings: CompanionSettings;
  readonly nodePath: string;
  /** The launch agent that is replaced. */
  readonly previousPlist: string | null;
  readonly load: boolean;
}

/**
 * From the old version to the new one. The launch agent is the commit point: until its file is
 * replaced, the old companion is complete and in use. A failed step puts everything back.
 */
export const switchVersion = Effect.fn("InstallSwitch.run")(function* (input: SwitchInput) {
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const launch = yield* LaunchControl;
  const paths = installedPaths(host, path);
  const versionFolder = path.join(paths.versions, input.version);
  const undo: Undo = [];

  const change = Effect.gen(function* () {
    const skillsChanged = yield* switchSkills(versionFolder, input.useOwnYoyo, undo);
    const write = (at: string, text: string, mode: number, proof: OwnershipProof) =>
      onPath(at, replaceFile({ at, text, mode, proof }, undo));
    yield* write(
      path.join(versionFolder, CONFIG_FILE_NAME),
      encodeSettings(input.settings),
      PRIVATE_FILE,
      OWN_SETTINGS,
    );
    const setup = renderSetupFile(paths.root, input.version);
    yield* write(paths.setup, setup, SETUP_FILE_MODE, OWN_SETUP_FILE);

    const { t3Home } = input.settings;
    const plist = renderLaunchAgent({
      nodePath: input.nodePath,
      bundle: path.join(versionFolder, BUNDLE_FILE_NAME),
      t3Home: t3Home === path.join(host.home, ".t3") ? null : t3Home,
    });
    yield* onPath(paths.plist, makeFolder(path.dirname(paths.plist), undo));
    yield* write(paths.plist, plist, PRIVATE_FILE, {
      isOurs: (text) => text === plist || text === input.previousPlist,
      ...SMALL_FILE,
    });
    if (input.load) {
      // It runs when the files are back, so it loads the previous agent again.
      const previous = input.previousPlist === null ? launch.unload : launch.load(paths.plist);
      undo.unshift(previous.pipe(Effect.ignore));
      yield* launch
        .load(paths.plist)
        .pipe(Effect.mapError((cause) => new SetupError({ reason: "launch_failed", cause })));
    }
    return skillsChanged;
  });
  return yield* change.pipe(
    Effect.onError(() => Effect.forEach(undo.toReversed(), (step) => step, { discard: true })),
  );
});
