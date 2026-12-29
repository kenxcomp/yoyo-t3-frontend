import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixtures seed and inspect the real filesystem.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import { runCommand } from "../src/command.ts";
import { CompanionSettings } from "../src/CompanionConfig.ts";
import { CompanionHost } from "../src/CompanionHost.ts";
import { installedPaths } from "../src/installedPaths.ts";
import { renderLaunchAgent } from "../src/launchAgent.ts";
import { LAUNCH_AGENT_LABEL, LaunchControl } from "../src/LaunchControl.ts";
import * as SetupModule from "../src/setup/Setup.ts";
import { SetupError, type SetupErrorReason } from "../src/setup/SetupError.ts";
import { temporaryHome } from "./home.ts";
import { listing, makePayload, realPackage, write } from "./payload.ts";

export const put = (file: string, text: string, mode?: number) =>
  Effect.promise(() => write(file, text, mode));
export const read = (file: string) => Effect.promise(() => NodeFSP.readFile(file, "utf8"));
export const absent = (file: string) =>
  Effect.promise(async () => expect(NodeFSP.lstat(file)).rejects.toMatchObject({ code: "ENOENT" }));
export const remove = (file: string) =>
  Effect.promise(() => NodeFSP.rm(file, { recursive: true, force: true }));
export const link = (target: string, file: string) =>
  Effect.promise(async () => {
    await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
    await NodeFSP.symlink(target, file);
  });

export const setupFixture = Effect.fn("SetupFixture.make")(function* () {
  const env = yield* temporaryHome();
  const tools = NodePath.join(env.home, "tools");
  const systemTools = NodePath.join(env.home, "system");
  const python = NodePath.join(tools, "python3");
  const git = NodePath.join(tools, "git");
  const xcodeSelect = NodePath.join(tools, "xcode-select");
  yield* put(python, '#!/bin/sh\nprintf "Python 3.11.0\\n"\n', 0o755);
  yield* put(git, '#!/bin/sh\nprintf "git version 2.49.0\\n"\n', 0o755);
  yield* put(xcodeSelect, "#!/bin/sh\nexit 1\n", 0o755);
  // Setup adds skills to `~/.claude` only if the user has that folder.
  yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(env.home, ".claude")));
  const payload = yield* Effect.promise(() => makePayload(env.frontend));
  const host = {
    ...env.host,
    uid: env.host.uid || 501,
    bundlePath: payload.bundle,
    toolFolders: [tools],
    systemTools,
    xcodeSelect,
    isProcessRunning: (pid: number) => pid === env.host.pid,
  };
  const path = yield* Path.Path.pipe(Effect.provide(env.layer));
  const paths = installedPaths(host, path);
  const events: Array<string> = [];
  let loaded = false;
  const launch = LaunchControl.of({
    load: (plist) =>
      Effect.sync(() => {
        events.push(plist);
        loaded = true;
      }),
    isLoaded: Effect.sync(() => loaded),
    unload: Effect.sync(() => {
      events.push("unload");
      loaded = false;
    }),
    restart: Effect.sync(() => {
      events.push("restart");
    }),
  });
  const hostLayer = (overrides: Partial<CompanionHost["Service"]> = {}) =>
    Layer.merge(
      env.layer,
      Layer.succeed(CompanionHost, CompanionHost.of({ ...host, ...overrides })),
    );
  const setup = (
    overrides: Partial<CompanionHost["Service"]> = {},
    launchControl = launch,
    /** Take the place of the real ones. */
    services?: Layer.Layer<FileSystem.FileSystem>,
  ) =>
    SetupModule.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          hostLayer(overrides),
          Layer.succeed(LaunchControl, launchControl),
          services ?? Layer.empty,
        ),
      ),
    );
  const install = (
    input: Parameters<SetupModule.Setup["Service"]["install"]>[0] = { load: false },
    overrides: Partial<CompanionHost["Service"]> = {},
  ) =>
    SetupModule.Setup.pipe(
      Effect.flatMap((service) => service.install(input)),
      Effect.provide(setup(overrides)),
    );
  const uninstall = SetupModule.Setup.pipe(
    Effect.flatMap((service) => service.uninstall({ load: false })),
    Effect.provide(setup()),
  );
  const update = Effect.promise(() => makePayload(NodePath.join(env.home, "new frontend"), 2));
  return {
    ...env,
    host,
    hostLayer,
    paths,
    payload,
    events,
    setup,
    install,
    uninstall,
    update,
    launch,
    git,
    python,
  };
});

export type SetupFixture = Effect.Success<ReturnType<typeof setupFixture>>;

export const refusal = <A>(
  action: Effect.Effect<A, SetupError>,
  reason: SetupErrorReason,
  subject?: string,
) =>
  Effect.gen(function* () {
    const error = yield* action.pipe(
      Effect.match({
        onFailure: (failure) => failure,
        onSuccess: () => expect.fail(`Expected setup to fail with ${reason}`),
      }),
    );
    const expected = new SetupError({ reason, subject });
    expect(error.reason).toBe(reason);
    expect(error.message).toBe(expected.message);
  });

const encodeManual = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({ bridge: Schema.String, python: Schema.String, t3Home: Schema.String }),
  ),
);
const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(CompanionSettings));

export const MANUAL_BUNDLE = [
  "#!/usr/bin/env node",
  `const label = "${LAUNCH_AGENT_LABEL}";`,
  `const host = "@t3tools/yoyo-companion/CompanionHost";`,
  "",
].join("\n");

export const seedManual = Effect.fn("SetupFixture.seedManual")(function* (
  env: SetupFixture,
  python = env.python,
) {
  const t3Home = NodePath.join(env.home, "old-t3");
  const bridge = NodePath.join(env.paths.manualBridge, "scripts/t3-native-bridge.py");
  yield* Effect.promise(() =>
    NodeFSP.cp(
      NodePath.join(env.payload.folder, "yoyo/plugins/t3-workflow"),
      env.paths.manualBridge,
      {
        recursive: true,
      },
    ),
  );
  yield* put(env.paths.manualBundle, MANUAL_BUNDLE);
  yield* put(env.paths.manualConfig, encodeManual({ bridge, python, t3Home }), 0o600);
  yield* put(
    env.paths.plist,
    renderLaunchAgent({
      nodePath: env.host.nodePath,
      bundle: env.paths.manualBundle,
      t3Home,
    }),
  );
  return { bridge, t3Home };
});

export const installedState = Effect.fn("SetupFixture.installedState")(function* (
  env: SetupFixture,
  payload = env.payload,
  t3Home = NodePath.join(env.home, ".t3"),
) {
  const root = NodePath.join(env.paths.versions, payload.id);
  expect(
    yield* Effect.promise(() =>
      NodeFSP.stat(root).then(
        (info) => info.isDirectory(),
        () => false,
      ),
    ),
    "installed version directory",
  ).toBe(true);
  const entries = yield* Effect.promise(() => listing(root));
  expect(
    entries
      .filter(
        (entry) =>
          entry.type === "file" && entry.path !== "config.json" && entry.path !== "manifest.json",
      )
      .map(({ path, mode, content }) => ({
        path,
        mode: mode.toString(8).padStart(4, "0"),
        sha256: content,
      }))
      .sort((left, right) => (left.path < right.path ? -1 : 1)),
  ).toEqual(payload.files);
  const config = NodePath.join(root, "config.json");
  expect(yield* read(config).pipe(Effect.flatMap(decodeSettings))).toEqual({
    python: env.python,
    t3Home,
  });
  expect(entries.find(({ path }) => path === "config.json")?.mode).toBe(0o600);
  expect(yield* read(env.paths.plist)).toContain(NodePath.join(root, "companion.mjs"));
  for (const file of payload.files) {
    const skill = /^yoyo\/plugins\/[^/]+\/skills\/([^/]+)\/SKILL\.md$/u.exec(file.path)?.[1];
    if (!skill) continue;
    for (const folder of env.paths.skillFolders) {
      expect(yield* Effect.promise(() => NodeFSP.realpath(NodePath.join(folder, skill)))).toBe(
        NodePath.join(root, NodePath.dirname(file.path)),
      );
    }
  }
});

const exists = (file: string) =>
  Effect.promise(() =>
    NodeFSP.lstat(file).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    ),
  );

/** Finishes an uninstall that was cut, as the user does, and then with the program itself. */
export const recoverUninstall = Effect.fn("SetupFixture.recoverUninstall")(function* (
  env: SetupFixture,
  version: string,
) {
  // The release program has direct access to launchd, so then only the injected Setup layer runs.
  if (!realPackage && (yield* exists(env.paths.setup))) {
    const result = yield* runCommand({
      program: "installed setup wrapper",
      command: "/bin/sh",
      args: [env.paths.setup, "uninstall", "--no-load"],
      env: { HOME: env.home, PATH: `${NodePath.dirname(env.host.nodePath)}:/usr/bin:/bin` },
      timeout: "10 seconds",
    }).pipe(Effect.provide(env.layer));
    expect(result.exitCode, "installed setup wrapper can finish uninstall").toBe(0);
  }
  if (!(yield* exists(env.paths.root))) return;
  if (!realPackage) {
    // The wrapper can't remove the last things after its own program. Nothing else may be left.
    const left = yield* Effect.promise(() => listing(env.paths.root));
    const known = [
      env.paths.setup,
      env.paths.lock,
      NodePath.join(env.paths.versions, version, "setup"),
      NodePath.join(env.paths.versions, version, "manifest.json"),
    ];
    expect(
      left
        .filter(({ type, path }) => {
          const at = NodePath.join(env.paths.root, path);
          return type !== "dir" && !known.some((file) => at === file || at.startsWith(`${file}.`));
        })
        .map(({ path }) => path),
    ).toEqual([]);
  }
  yield* SetupModule.Setup.pipe(
    Effect.flatMap((setup) => setup.uninstall({ load: false })),
    Effect.provide(
      env.setup({
        bundlePath: NodePath.join(env.paths.versions, version, "companion.mjs"),
        pid: 90_002,
        isProcessRunning: () => false,
      }),
    ),
  );
});
