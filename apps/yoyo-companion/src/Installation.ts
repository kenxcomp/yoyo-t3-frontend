import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { encodeSettings, readInstalledSettings } from "./CompanionConfig.ts";
import { CompanionHost } from "./CompanionHost.ts";
import { readFrontendSelection } from "./DesktopFrontend.ts";
import { isFrontendFolder, retractEndpoint } from "./EndpointPublisher.ts";
import {
  entryAt,
  isFileAt,
  PRIVATE_FILE,
  PRIVATE_FOLDER,
  readOwnFile,
  removeFile,
  writeFileAtomically,
} from "./files.ts";
import { installedPaths } from "./installedPaths.ts";
import {
  isOurLaunchAgent,
  LAUNCH_AGENT_PATH,
  launchAgentNode,
  renderLaunchAgent,
} from "./launchAgent.ts";
import { LaunchControl } from "./LaunchControl.ts";

export class InstallationError extends Schema.TaggedError<InstallationError>()(
  "InstallationError",
  {
    reason: Schema.Literals([
      "unsupported_platform",
      "bridge_not_found",
      "python_not_found",
      "bundle_not_found",
      /** Something that this command did not write is at one of its paths. */
      "foreign_file",
      "file_error",
      "launch_failed",
    ]),
    path: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The companion command failed (${this.reason})${this.path === undefined ? "" : `: ${this.path}`}.`;
  }
}

export interface InstallationStatus {
  readonly installed: boolean;
  readonly loaded: boolean;
  /** False if the Node that `install` recorded is gone. */
  readonly nodeFound: boolean;
  readonly bridgeFound: boolean;
  /** Whether T3 Code has this frontend selected as a folder. */
  readonly frontendFound: boolean;
}

/** `load: false` only writes or removes files, for isolated runs. */
export class Installation extends Context.Service<
  Installation,
  {
    readonly install: (input: {
      readonly bridge: string;
      readonly t3Home?: string | undefined;
      readonly python?: string | undefined;
      readonly load: boolean;
    }) => Effect.Effect<void, InstallationError>;
    readonly uninstall: (input: {
      readonly load: boolean;
    }) => Effect.Effect<void, InstallationError>;
    readonly status: Effect.Effect<InstallationStatus, InstallationError>;
    readonly disconnect: Effect.Effect<void, InstallationError>;
  }
>()("@t3tools/yoyo-companion/Installation") {}

const SYSTEM_PYTHON = "/usr/bin/python3";

const foreign = (path: string) => new InstallationError({ reason: "foreign_file", path });
const launchFailed = (cause: unknown) => new InstallationError({ reason: "launch_failed", cause });

const make = Effect.gen(function* () {
  const host = yield* CompanionHost;
  const launch = yield* LaunchControl;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<CompanionHost | FileSystem.FileSystem | Path.Path>();
  const paths = installedPaths(host, path);

  const files = <A, E>(
    at: string,
    effect: Effect.Effect<A, E, CompanionHost | FileSystem.FileSystem | Path.Path>,
  ) =>
    effect.pipe(
      Effect.provideContext(services),
      Effect.mapError((cause) => new InstallationError({ reason: "file_error", path: at, cause })),
    );

  const requireMac = Effect.suspend(() =>
    host.platform === "darwin"
      ? Effect.void
      : Effect.fail(new InstallationError({ reason: "unsupported_platform" })),
  );

  const readPlist = files(paths.plist, readOwnFile(paths.plist, { maxBytes: 64 * 1024 }));

  /** Runs before the first change, so that a refusal leaves everything as it was. */
  const requireOurs = Effect.fnUntraced(function* () {
    for (const folder of [paths.support, paths.logs]) {
      const entry = yield* files(folder, entryAt(folder));
      if (entry !== null && entry.type !== "Directory") return yield* foreign(folder);
    }
    for (const file of [paths.bundle, paths.config, paths.published, paths.log, paths.plist]) {
      const entry = yield* files(file, entryAt(file));
      if (entry !== null && entry.type !== "File") return yield* foreign(file);
    }
    const plist = yield* readPlist;
    if (plist !== null && !isOurLaunchAgent(plist)) return yield* foreign(paths.plist);
  });

  const findPython = Effect.fnUntraced(function* (given: string | undefined) {
    const candidates =
      given === undefined
        ? [
            SYSTEM_PYTHON,
            ...LAUNCH_AGENT_PATH.split(":").map((folder) => path.join(folder, "python3")),
          ]
        : [path.resolve(given)];
    for (const candidate of candidates) {
      if (yield* isFileAt(candidate)) return candidate;
    }
    return yield* new InstallationError({
      reason: "python_not_found",
      ...(given === undefined ? {} : { path: given }),
    });
  }, Effect.provideContext(services));

  const ensureFolder = Effect.fnUntraced(function* (folder: string) {
    yield* fileSystem.makeDirectory(folder, { recursive: true, mode: PRIVATE_FOLDER });
    yield* fileSystem.chmod(folder, PRIVATE_FOLDER);
  });

  const install: Installation["Service"]["install"] = Effect.fn("Installation.install")(
    function* (input) {
      yield* requireMac;
      const bridge = path.resolve(input.bridge);
      if (!(yield* isFileAt(bridge).pipe(Effect.provideContext(services)))) {
        return yield* new InstallationError({ reason: "bridge_not_found", path: bridge });
      }
      const python = yield* findPython(input.python);
      if (!(yield* isFileAt(host.bundlePath).pipe(Effect.provideContext(services)))) {
        return yield* new InstallationError({ reason: "bundle_not_found", path: host.bundlePath });
      }
      yield* requireOurs();

      const defaultHome = path.join(host.home, ".t3");
      const t3Home = input.t3Home === undefined ? defaultHome : path.resolve(input.t3Home);
      const bundle = yield* files(host.bundlePath, fileSystem.readFile(host.bundlePath));
      yield* files(paths.support, ensureFolder(paths.support));
      yield* files(paths.logs, ensureFolder(paths.logs));
      yield* files(paths.bundle, writeFileAtomically(paths.bundle, bundle, PRIVATE_FILE));
      yield* files(
        paths.config,
        writeFileAtomically(paths.config, encodeSettings({ bridge, python, t3Home }), PRIVATE_FILE),
      );
      const agents = path.dirname(paths.plist);
      yield* files(agents, fileSystem.makeDirectory(agents, { recursive: true }));
      const plist = renderLaunchAgent({
        nodePath: host.nodePath,
        bundle: paths.bundle,
        t3Home: t3Home === defaultHome ? null : t3Home,
      });
      yield* files(paths.plist, writeFileAtomically(paths.plist, plist, PRIVATE_FILE));
      if (input.load) yield* launch.load(paths.plist).pipe(Effect.mapError(launchFailed));
    },
  );

  /** Removes a folder of ours. Something that a user put into it stays, and so does the folder. */
  const removeOwnFolder = Effect.fnUntraced(function* (folder: string) {
    const entry = yield* entryAt(folder);
    if (entry === null) return;
    const left = yield* fileSystem.readDirectory(folder);
    if (left.length === 0) yield* fileSystem.remove(folder);
  });

  const uninstall: Installation["Service"]["uninstall"] = Effect.fn("Installation.uninstall")(
    function* (input) {
      yield* requireMac;
      yield* requireOurs();
      if (input.load) yield* launch.unload.pipe(Effect.mapError(launchFailed));
      yield* files(paths.published, retractEndpoint);
      for (const file of [paths.plist, paths.bundle, paths.config, paths.log]) {
        yield* files(file, removeFile(file));
      }
      yield* files(paths.support, removeOwnFolder(paths.support));
      yield* files(paths.logs, removeOwnFolder(paths.logs));
    },
  );

  const status = Effect.fn("Installation.status")(function* () {
    yield* requireMac;
    const plist = yield* readPlist.pipe(Effect.orElseSucceed(() => null));
    const settings = yield* readInstalledSettings().pipe(Effect.orElseSucceed(() => null));
    const node = plist === null ? null : launchAgentNode(plist);
    const directory =
      settings === null
        ? null
        : yield* readFrontendSelection(settings.t3Home).pipe(
            Effect.map((selection) => selection.directory),
            Effect.orElseSucceed(() => null),
          );
    return {
      installed:
        plist !== null &&
        isOurLaunchAgent(plist) &&
        settings !== null &&
        (yield* isFileAt(paths.bundle)),
      loaded: yield* launch.isLoaded.pipe(Effect.mapError(launchFailed)),
      nodeFound: node !== null && (yield* isFileAt(node)),
      bridgeFound: settings !== null && (yield* isFileAt(settings.bridge)),
      frontendFound: directory !== null && (yield* isFrontendFolder(directory)),
    } satisfies InstallationStatus;
  }, Effect.provideContext(services));

  const disconnect = Effect.fn("Installation.disconnect")(function* () {
    yield* requireMac;
    yield* launch.restart.pipe(Effect.mapError(launchFailed));
  });

  return Installation.of({ install, uninstall, status: status(), disconnect: disconnect() });
});

export const layer: Layer.Layer<
  Installation,
  never,
  CompanionHost | LaunchControl | FileSystem.FileSystem | Path.Path
> = Layer.effect(Installation, make);
