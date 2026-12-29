import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The real Python compiles a script of the fixture.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The bytes of a compiled file are changed.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import { listing, realPackage } from "../../testkit/payload.ts";
import { pythonStart, scriptAt, statusOf } from "../../testkit/pythonBridge.ts";
import {
  absent,
  installedState,
  link,
  put,
  read,
  refusal,
  remove,
  setupFixture,
} from "../../testkit/setup.ts";
import { LAUNCH_AGENT_LABEL } from "../LaunchControl.ts";
import * as Log from "../log.ts";
import { uninstallSummary } from "./summary.ts";
import { Setup } from "./Setup.ts";

const snapshot = (root: string) => Effect.promise(() => listing(root));
const workflow = (version: string) => NodePath.join(version, "yoyo/plugins/t3-workflow");

it.live("YB-06 preserves foreign files, records and indirect links across repeated uninstall", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install();
    const records = NodePath.join(env.home, ".config/t3-workflow");
    yield* put(NodePath.join(records, "records"), "existing records", 0o600);
    const unknown = NodePath.join(env.paths.root, "foreign-note");
    const lookalikes = [`${env.paths.lock}.foreign-note`, `${env.paths.setup}.tmp.foreign-note`];
    const alias = NodePath.join(env.home, "user-skill-alias");
    const skill = NodePath.join(env.paths.skillFolders[0], "private-workflow");
    for (const file of [unknown, ...lookalikes]) yield* put(file, "keep me", 0o600);
    yield* link(
      NodePath.join(
        env.paths.versions,
        env.payload.id,
        "yoyo/plugins/t3-workflow/skills/t3-branch-coordinator",
      ),
      alias,
    );
    yield* link(alias, skill);
    yield* put(NodePath.join(env.paths.skillFolders[0], "unrelated/SKILL.md"), "private skill");
    const before = yield* snapshot(env.home);
    const report = yield* env.uninstall;
    expect(report.foreignFiles).toEqual(expect.arrayContaining([unknown, ...lookalikes]));
    expect(uninstallSummary(report)).toContain(
      `${unknown} was not made by this program and is kept.`,
    );
    expect(uninstallSummary(report)).toContain(
      "To get the normal interface back, choose View → Restore Bundled Frontend in T3 Code.",
    );
    const after = yield* snapshot(env.home);
    const preserved = (entry: (typeof before)[number]) =>
      entry.path.startsWith(".config/t3-workflow") ||
      /unrelated|private-workflow|user-skill-alias|foreign-note/u.test(entry.path);
    expect(after.filter(preserved)).toEqual(before.filter(preserved));
    yield* absent(env.paths.plist);
    yield* absent(NodePath.join(env.paths.skillFolders[0], "t3-branch-coordinator"));
    yield* env.uninstall;
    expect(yield* snapshot(env.home)).toEqual(after);
    expect(env.events).toEqual([]);
  }),
);

it.live.each(["keep my notes", "2026-01-01T00:00:00.000Z started\nTODO call", "a\n"])(
  "YB-06 keeps files of others in folders and under names that setup uses itself, log %j",
  (log) =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      yield* env.install();
      const { versions, support, logs } = env.paths;
      const scripts = NodePath.dirname(scriptAt(workflow(NodePath.join(versions, env.payload.id))));
      const own = [
        NodePath.join(versions, ".new-backup/notes"),
        NodePath.join(versions, `.new-${env.payload.id}-abc124/manifest.json`),
        NodePath.join(versions, `.new-${env.payload.id}-abc123/notes`),
        NodePath.join(versions, ".new-skills-abc123/skills/notes"),
        NodePath.join(scripts, "__pycache__/notes"),
        NodePath.join(scripts, "__pycache__/notes.cpython-311.pyc"),
        NodePath.join(scripts, "__pycache__/t3-native-bridge.cpython-312.pyc"),
      ];
      for (const file of own) yield* put(file, "keep me\n", 0o600);
      // Each one looks like the file of ours that can be at its place.
      const alike = [
        [NodePath.join(support, "companion.mjs"), `#!/usr/bin/env node\n"${LAUNCH_AGENT_LABEL}"\n`],
        [NodePath.join(support, "config.json"), `{"bridge":"a","python":"b","t3Home":"c"}`],
        [NodePath.join(logs, "companion.log"), log],
      ] as const;
      for (const [file, text] of alike) yield* put(file, text, 0o600);
      own.push(...alike.map(([file]) => file));
      // Compiled for real, and the same file once more as if it came from another copy of the script.
      const compiled = NodePath.join(scripts, "__pycache__/t3-native-bridge.cpython-311.pyc");
      const copied = NodePath.join(scripts, "__pycache__/t3-native-bridge.cpython-310.pyc");
      yield* Effect.promise(async () => {
        const source = `${scripts}/t3-native-bridge.py`;
        const code = "import py_compile, sys; py_compile.compile(sys.argv[1], sys.argv[2])";
        NodeChildProcess.execFileSync("python3", ["-c", code, source, compiled]);
        const bytes = await NodeFSP.readFile(compiled);
        bytes.writeUInt32LE(bytes.readUInt32LE(8) - 1, 8);
        await NodeFSP.writeFile(copied, bytes);
      });
      own.push(copied);
      const kept = Effect.forEach(own, snapshot);
      const before = yield* kept;
      yield* env.install();
      // What the helper does with its log when it starts.
      yield* Log.logEvent("started").pipe(
        Effect.provide(Log.layer.pipe(Layer.provide(env.hostLayer()))),
      );
      expect(yield* kept).toEqual(before);
      const settings = NodePath.join(versions, env.payload.id, "config.json");
      yield* put(settings, `{"python":"a","t3Home":"b"}`, 0o600);
      own.push(settings);
      const last = yield* kept;
      const report = yield* env.uninstall;
      expect(yield* kept).toEqual(last);
      yield* absent(compiled);
      yield* absent(scriptAt(workflow(NodePath.join(versions, env.payload.id))));
      for (const file of own) {
        expect(report.foreignFiles.some((named) => file.startsWith(named))).toBe(true);
      }
    }),
);

// Each one can't be read as ours, for another reason. A link is refused before.
it.effect.each([
  ["too large", "x".repeat(17 * 1024 * 1024), 0o600],
  ["larger than settings", "x".repeat(65 * 1024), 0o600],
  ["unreadable", "keep me\n", 0o000],
] as const)("YB-06 keeps a file of others that is %s", ([, text, mode]) =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install();
    const { versions, support, logs } = env.paths;
    const files = [
      NodePath.join(versions, env.payload.id, "config.json"),
      NodePath.join(support, "companion.mjs"),
      NodePath.join(support, "config.json"),
      NodePath.join(logs, "companion.log"),
    ];
    for (const file of files) {
      yield* remove(file);
      yield* put(file, text);
      yield* Effect.promise(() => NodeFSP.chmod(file, mode));
    }
    yield* Log.logEvent("started").pipe(
      Effect.provide(Log.layer.pipe(Layer.provide(env.hostLayer()))),
    );
    const report = yield* env.uninstall;
    expect(report.foreignFiles).toEqual(expect.arrayContaining(files));
    for (const file of files) {
      yield* Effect.promise(() => NodeFSP.chmod(file, 0o600));
      expect((yield* read(file)) === text).toBe(true);
    }
  }),
);

it.effect.each([10, 65 * 1024])("YB-06 keeps settings with a note of %i characters", (length) =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install();
    const note = "x".repeat(length);
    const settings = { python: "/usr/bin/python3", t3Home: "/old", note };
    const files = [
      [NodePath.join(env.paths.versions, env.payload.id, "config.json"), settings],
      [
        NodePath.join(env.paths.support, "config.json"),
        { ...settings, bridge: "/old/scripts/t3-native-bridge.py" },
      ],
    ] as const;
    for (const [file, content] of files) yield* put(file, JSON.stringify(content));
    const report = yield* env.uninstall;
    expect(report.foreignFiles).toEqual(expect.arrayContaining(files.map(([file]) => file)));
    for (const [file, content] of files) {
      expect((yield* read(file)) === JSON.stringify(content)).toBe(true);
    }
  }),
);

it.effect(
  "YB-12 finds a hook in a home with an apostrophe, as the installer of Yoyo quotes it",
  () =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const home = NodePath.join(env.home, "o'connor");
      const file = NodePath.join(home, ".claude/settings.json");
      const script = scriptAt(
        NodePath.join(home, ".local/share/yoyo-t3-frontend/versions/0123456789abcdef"),
      );
      const quoted = `'${script.replaceAll("'", `'"'"'`)}'`;
      yield* put(file, JSON.stringify({ command: `python3 ${quoted} stop` }));
      yield* refusal(
        Setup.pipe(
          Effect.flatMap((setup) => setup.uninstall({ load: false })),
          Effect.provide(env.setup({ home })),
        ),
        "hooks_in_use",
        file,
      );
    }),
);

it.effect("YB-12 finds a hook whatever way JSON spells its path", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install();
    const file = NodePath.join(env.home, ".claude/settings.json");
    const script = scriptAt(workflow(NodePath.join(env.paths.versions, env.payload.id)));
    yield* put(file, JSON.stringify({ hooks: [script] }).replaceAll("/", "\\u002f"));
    yield* refusal(env.uninstall, "hooks_in_use", file);
  }),
);

it.effect.each([".claude/settings.json", ".codex/hooks.json", ".gemini/config/hooks.json"])(
  "YB-12 leaves the installation unchanged when %s refers to it",
  (path) =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      yield* env.install();
      const file = NodePath.join(env.home, path);
      yield* put(
        file,
        JSON.stringify({
          hooks: [scriptAt(workflow(NodePath.join(env.paths.versions, env.payload.id)))],
        }),
      );
      const before = yield* snapshot(env.home);
      yield* refusal(env.uninstall, "hooks_in_use", file);
      expect(yield* snapshot(env.home)).toEqual(before);
    }),
);

it.live(
  "YB-12 ends the owned bridge from an earlier T3 home and leaves a foreign bridge running",
  () =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const oldHome = NodePath.join(env.home, "old-t3");
      yield* env.install({ load: false, t3Home: oldHome });
      yield* installedState(env, env.payload, oldHome);
      const next = yield* env.update;
      yield* env.install({ load: false, t3Home: env.config.t3Home }, { bundlePath: next.bundle });
      const owned = yield* pythonStart(
        env,
        scriptAt(workflow(NodePath.join(env.paths.versions, env.payload.id))),
        oldHome,
      );
      const foreign = yield* pythonStart(
        env,
        scriptAt(workflow(env.payload.folder)),
        env.config.t3Home,
      );
      expect((yield* statusOf(env, oldHome)).service.instanceId).toBe(owned.instanceId);
      yield* env.uninstall;
      expect(yield* Effect.exit(statusOf(env, oldHome))).toMatchObject({ _tag: "Failure" });
      expect((yield* statusOf(env, env.config.t3Home)).service.instanceId).toBe(foreign.instanceId);
    }),
);

// The real bridge has no fixture command to hold its drain open.
if (!realPackage) {
  it.live("YB-12 reports and keeps a version while the checked bridge instance still drains", () =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      yield* env.install();
      yield* installedState(env);
      const version = NodePath.join(env.paths.versions, env.payload.id);
      const hold = NodePath.join(env.config.t3Home, "hold-drain");
      yield* put(hold, "");
      const service = yield* pythonStart(env, scriptAt(workflow(version)), env.config.t3Home);
      const report = yield* Setup.pipe(
        Effect.flatMap((setup) => setup.uninstall({ load: false })),
        Effect.provide(env.setup({ bridgeEndLimitMs: 50 })),
      );
      expect(report.usedVersions).toContain(version);
      expect(yield* statusOf(env, env.config.t3Home)).toMatchObject({
        service: { instanceId: service.instanceId },
        draining: true,
      });
      expect(uninstallSummary(report)).toContain(
        `${version} is still used by a running program. Run this command again when it has ended.`,
      );
      const contents = yield* snapshot(version);
      expect(contents.map(({ path }) => path)).toEqual(
        expect.arrayContaining(["setup", "companion.mjs"]),
      );
    }),
  );
}

// Only the stand-in can publish a successor while leaving its predecessor alive.
if (!realPackage) {
  it.live("YB-12 a successor at the inspected socket survives uninstall", () =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      yield* env.install();
      yield* installedState(env);
      const version = NodePath.join(env.paths.versions, env.payload.id);
      const t3Home = env.config.t3Home;
      const before = yield* pythonStart(env, scriptAt(workflow(version)), t3Home);
      const outerScope = yield* Scope.Scope;
      const fs = yield* FileSystem.FileSystem.pipe(Effect.provide(env.layer));
      let successor: string | undefined;
      const swap = () =>
        pythonStart(env, scriptAt(workflow(env.payload.folder)), t3Home, "replace").pipe(
          Effect.provideService(Scope.Scope, outerScope),
          Effect.orDie,
          Effect.tap((service) =>
            Effect.sync(() => {
              successor = service.instanceId;
            }),
          ),
        );
      const intercepted: FileSystem.FileSystem = {
        ...fs,
        open: (path, options) =>
          fs.open(path, options).pipe(
            Effect.map((file) =>
              NodePath.basename(path) !== "discovery.json"
                ? file
                : new Proxy(file, {
                    get: (target, key) => {
                      if (key !== "readAlloc") return Reflect.get(target, key, target);
                      return (size: Parameters<typeof target.readAlloc>[0]) =>
                        target
                          .readAlloc(size)
                          .pipe(Effect.tap(() => (successor === undefined ? swap() : Effect.void)));
                    },
                  }),
            ),
          ),
      };
      const result = yield* Setup.pipe(
        Effect.flatMap((setup) => setup.uninstall({ load: false })),
        Effect.provide(
          env.setup(
            { bridgeEndLimitMs: 10_000 },
            env.launch,
            Layer.succeed(FileSystem.FileSystem, intercepted),
          ),
        ),
      );
      const after = yield* statusOf(env, t3Home);
      expect(successor).toBeDefined();
      expect(after.service.instanceId).toBe(successor);
      expect(after.service.instanceId).not.toBe(before.instanceId);
      expect(after.draining).toBe(false);
      expect(result.usedVersions).toContain(version);
    }),
  );
}
