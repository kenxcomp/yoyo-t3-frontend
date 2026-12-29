import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { CompanionHost } from "../CompanionHost.ts";
import { retractEndpoint } from "../EndpointPublisher.ts";
import { entryAt, readOwnFile, removeFile, TEMPORARY_SUFFIX } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { LaunchControl } from "../LaunchControl.ts";
import { endBridges, knownT3Homes, versionsInUse } from "./bridgeEnd.ts";
import { findYoyo, type FoundYoyo } from "./findYoyo.ts";
import { switchVersion, withoutInterruption } from "./installSwitch.ts";
import { onPath } from "./onPath.ts";
import {
  readInstalledAgent,
  requireNoHooks,
  requireOurs,
  requireOurVersion,
  versionOfSetupFile,
} from "./ownership.ts";
import { isVersionId } from "./ownPaths.ts";
import { YOYO_FOLDER } from "./payload.ts";
import { ensureVersion, readPayload, removeUnfinished } from "./payloadFiles.ts";
import { removeVersions } from "./removeVersions.ts";
import { requirePrograms, requireUserOnMac } from "./Requirements.ts";
import { SetupError } from "./SetupError.ts";
import { pidOfClaim, withSetupLock } from "./setupLock.ts";
import { readStatus } from "./SetupStatus.ts";
import { skillFolders } from "./skillFolders.ts";
import { ownLinksIn, rehearseInstallers, removeOwnLinks } from "./SkillLinks.ts";
import { configuredT3Home } from "./t3Home.ts";

export interface InstallReport {
  /** The ID of the payload that is active now. */
  readonly version: string;
  readonly yoyo: Extract<FoundYoyo, { readonly kind: "foreign" | "own" }>;
  /** Whether a skill link was made, moved or removed. Agent sessions then need a restart. */
  readonly skillsChanged: boolean;
}

export interface UninstallReport {
  /** Entries in our folders that we did not write. They stay. */
  readonly foreignFiles: ReadonlyArray<string>;
  /** Version folders that a running process still uses. They stay until the next run. */
  readonly usedVersions: ReadonlyArray<string>;
  /** The bridge copy of the setup by hand, if there is one. It stays. */
  readonly manualBridge: string | null;
}

export interface SetupStatus {
  /** The version that the launch agent runs. Null if none of ours is installed. */
  readonly version: string | null;
  readonly loaded: boolean;
  /** False if the Node of the launch agent is gone. */
  readonly nodeFound: boolean;
  readonly yoyo: FoundYoyo;
  /** Whether T3 Code has a folder with this frontend selected. */
  readonly frontendSelected: boolean;
  /** Whether the payload in that folder is the installed one. Null if it has none. */
  readonly frontendIsSame: boolean | null;
}

/** `load: false` never calls `LaunchControl`, for isolated runs. */
export class Setup extends Context.Service<
  Setup,
  {
    readonly install: (input: {
      readonly t3Home?: string | undefined;
      readonly python?: string | undefined;
      readonly load: boolean;
    }) => Effect.Effect<InstallReport, SetupError>;
    readonly uninstall: (input: {
      readonly load: boolean;
    }) => Effect.Effect<UninstallReport, SetupError>;
    readonly status: Effect.Effect<SetupStatus, SetupError>;
    readonly disconnect: Effect.Effect<void, SetupError>;
  }
>()("@t3tools/yoyo-companion/setup/Setup") {}

/** The Yoyo that `install` works with. Fails if two of them would be mixed. */
const requireUsableYoyo = Effect.gen(function* () {
  const yoyo = yield* findYoyo;
  if (yoyo.kind === "refused") {
    return yield* new SetupError({ reason: yoyo.reason, subject: yoyo.folder });
  }
  if (yoyo.kind === "own" && yoyo.mixedWith !== null) {
    return yield* new SetupError({ reason: "yoyo_mixed", subject: yoyo.mixedWith });
  }
  return yoyo.kind === "foreign" ? yoyo : null;
});

const install = Effect.fnUntraced(function* (input: Parameters<Setup["Service"]["install"]>[0]) {
  yield* requireUserOnMac;
  const { python, node } = yield* requirePrograms(input.python);
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const paths = installedPaths(host, path);
  const payload = yield* readPayload(path.dirname(host.bundlePath));
  const version = payload.manifest.id;
  const requireUnchanged = Effect.gen(function* () {
    yield* requireOurs();
    yield* requireOurVersion(payload.manifest);
    return yield* requireUsableYoyo;
  });
  yield* requireUnchanged;

  const run = Effect.gen(function* () {
    // Another setup can have ended between the first look and the lock.
    const foreign = yield* requireUnchanged;
    const agent = yield* readInstalledAgent();
    const t3Home =
      input.t3Home === undefined
        ? yield* configuredT3Home(agent?.version ?? null)
        : path.resolve(input.t3Home);
    const versionFolder = yield* ensureVersion(payload);
    if (foreign === null) yield* rehearseInstallers(versionFolder);

    const yoyo: InstallReport["yoyo"] = foreign ?? {
      kind: "own",
      root: path.join(versionFolder, YOYO_FOLDER, "plugins/t3-workflow"),
      mixedWith: null,
    };
    const finish = Effect.gen(function* () {
      // The switch can replace the only file that names the home of a running bridge.
      const t3Homes = [...(yield* knownT3Homes()), t3Home];
      const skillsChanged = yield* switchVersion({
        version,
        useOwnYoyo: foreign === null,
        settings: { python, t3Home },
        nodePath: node,
        previousPlist: agent?.plist ?? null,
        load: input.load,
      });
      yield* endBridges({ t3Homes, keep: yoyo.root });
      for (const file of [paths.manualBundle, paths.manualConfig]) {
        yield* onPath(file, removeFile(file));
      }
      yield* onPath(paths.versions, removeUnfinished());
      return { version, yoyo, skillsChanged } satisfies InstallReport;
    });
    return yield* withoutInterruption(finish);
  });
  return yield* withSetupLock(run);
});

/** Removes a folder of ours if it is empty. Returns what somebody else put there. */
const removeOwnFolder = Effect.fnUntraced(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* entryAt(folder)) === null) return [];
  const left = yield* fileSystem.readDirectory(folder);
  if (left.length === 0) yield* fileSystem.remove(folder);
  return left.map((name) => path.join(folder, name));
});

/** What is directly in the root and was never written by this program. */
const foreignInRoot = Effect.fnUntraced(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = installedPaths(yield* CompanionHost, path);
  const known = [paths.versions, paths.setup, `${paths.setup}${TEMPORARY_SUFFIX}`, paths.lock];
  return (yield* fileSystem.readDirectory(paths.root))
    .filter((name) => pidOfClaim(path.basename(paths.lock), name) === null)
    .map((name) => path.join(paths.root, name))
    .filter((at) => !known.includes(at) && at !== paths.manualBridge);
});

const NOTHING_REMOVED: UninstallReport = { foreignFiles: [], usedVersions: [], manualBridge: null };

const uninstall = Effect.fnUntraced(function* (
  input: Parameters<Setup["Service"]["uninstall"]>[0],
) {
  yield* requireUserOnMac;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const launch = yield* LaunchControl;
  const paths = installedPaths(yield* CompanionHost, path);
  // A skill folder that leads nowhere holds no link of ours.
  const folders = yield* skillFolders("skip");
  const requireRemovable = requireOurs().pipe(Effect.andThen(requireNoHooks()));
  yield* requireRemovable;

  const isThere = (at: string) =>
    onPath(at, entryAt(at)).pipe(Effect.map((entry) => entry !== null));
  let isInstalled = false;
  for (const at of [paths.root, paths.plist, paths.support, paths.logs]) {
    isInstalled ||= yield* isThere(at);
  }
  for (const folder of folders) {
    isInstalled ||= (yield* onPath(folder.path, ownLinksIn(folder))).size > 0;
  }
  if (!isInstalled) return NOTHING_REMOVED;

  const run = Effect.gen(function* () {
    yield* requireRemovable;
    if (input.load) {
      yield* launch.unload.pipe(
        Effect.mapError((cause) => new SetupError({ reason: "launch_failed", cause })),
      );
    }
    yield* onPath(paths.published, retractEndpoint);
    yield* endBridges({ t3Homes: yield* knownT3Homes(), keep: null });
    const hasVersions = yield* isThere(paths.versions);
    const versions = hasVersions
      ? (yield* onPath(paths.versions, fileSystem.readDirectory(paths.versions))).filter(
          isVersionId,
        )
      : [];
    const used = yield* versionsInUse(versions);

    for (const folder of folders) yield* onPath(folder.path, removeOwnLinks(folder));
    for (const file of [paths.plist, paths.manualBundle, paths.manualConfig, paths.log]) {
      yield* onPath(file, removeFile(file));
    }
    const foreignFiles = [
      ...(yield* onPath(paths.support, removeOwnFolder(paths.support))),
      ...(yield* onPath(paths.logs, removeOwnFolder(paths.logs))),
      ...(yield* onPath(paths.root, foreignInRoot())),
    ];
    if (hasVersions) {
      const setup = yield* onPath(paths.setup, readOwnFile(paths.setup, { maxBytes: 64 * 1024 }));
      const namedBySetup = setup === null ? null : versionOfSetupFile(setup);
      foreignFiles.push(...(yield* removeVersions({ used, namedBySetup })));
    }
    if (used.length === 0) {
      if (hasVersions) yield* onPath(paths.versions, removeOwnFolder(paths.versions));
      yield* onPath(paths.setup, removeFile(paths.setup));
    }
    return {
      foreignFiles,
      usedVersions: used.map((version) => path.join(paths.versions, version)),
      manualBridge: (yield* isThere(paths.manualBridge)) ? paths.manualBridge : null,
    } satisfies UninstallReport;
  });
  return yield* withSetupLock(run);
});

const disconnect = Effect.fn("Setup.disconnect")(function* () {
  yield* requireUserOnMac;
  const launch = yield* LaunchControl;
  const agent = yield* readInstalledAgent().pipe(Effect.orElseSucceed(() => null));
  if (agent === null) return yield* new SetupError({ reason: "not_installed" });
  yield* launch.restart.pipe(
    Effect.mapError((cause) => new SetupError({ reason: "launch_failed", cause })),
  );
});

const make = Effect.gen(function* () {
  const services = yield* Effect.context<
    | CompanionHost
    | LaunchControl
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
  >();
  return Setup.of({
    install: Effect.fn("Setup.install")(install, Effect.provideContext(services)),
    uninstall: Effect.fn("Setup.uninstall")(uninstall, Effect.provideContext(services)),
    status: readStatus().pipe(Effect.provideContext(services)),
    disconnect: disconnect().pipe(Effect.provideContext(services)),
  });
});

/**
 * Changes files only through `FileSystem` and starts programs only through `ChildProcessSpawner`,
 * so a test can stop it after each single change.
 */
export const layer: Layer.Layer<
  Setup,
  never,
  | CompanionHost
  | LaunchControl
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
> = Layer.effect(Setup, make);
