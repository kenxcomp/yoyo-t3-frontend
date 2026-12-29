import { it } from "@effect/vitest";
import { ENDPOINT_FILE_NAME } from "@t3tools/yoyo-link/companion";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Inspect real links at the simulated process cut.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import { listing } from "../../testkit/payload.ts";
import { cutServices } from "../../testkit/setupCuts.ts";
import {
  absent,
  installedState,
  MANUAL_BUNDLE,
  put,
  read,
  recoverUninstall,
  refusal,
  remove,
  seedManual,
  setupFixture,
  type SetupFixture,
} from "../../testkit/setup.ts";
import { LaunchControl, LaunchControlError } from "../LaunchControl.ts";
import { findYoyo } from "./findYoyo.ts";
import { Setup } from "./Setup.ts";
import { withSetupLock } from "./setupLock.ts";

const snapshot = (path: string) => Effect.promise(() => listing(path));

const invariant = Effect.fn("SetupFixture.invariant")(function* (
  env: SetupFixture,
  payloads: ReadonlyArray<SetupFixture["payload"]>,
) {
  const checked = new Set<string>();
  const check = Effect.fn("SetupFixture.completeVersion")(function* (target: string) {
    const id = NodePath.relative(env.paths.versions, target).split("/")[0];
    const payload = payloads.find((entry) => entry.id === id);
    expect(payload, target).toBeDefined();
    if (!payload || checked.has(payload.id)) return;
    checked.add(payload.id);
    const root = NodePath.join(env.paths.versions, payload.id);
    const entries = yield* snapshot(root);
    for (const file of payload.files) {
      expect(entries.find(({ path }) => path === file.path)).toMatchObject({
        type: "file",
        mode: Number.parseInt(file.mode, 8),
        content: file.sha256,
      });
    }
  });
  const entries = yield* snapshot(env.home);
  const skillLinks = entries.filter(
    ({ type, path }) =>
      type === "link" &&
      env.paths.skillFolders.some((folder) =>
        NodePath.join(env.home, path).startsWith(folder + "/"),
      ),
  );
  for (const { path } of skillLinks) {
    yield* check(yield* Effect.promise(() => NodeFSP.realpath(NodePath.join(env.home, path))));
  }
  const plist = entries.find(({ path }) => NodePath.join(env.home, path) === env.paths.plist);
  if (plist) {
    const text = yield* read(env.paths.plist);
    if (text.includes(env.paths.manualBundle)) {
      expect(yield* read(env.paths.manualBundle)).toBe(MANUAL_BUNDLE);
    } else {
      const named = payloads.find(({ id }) =>
        text.includes(NodePath.join(env.paths.versions, id, "companion.mjs")),
      );
      expect(named).toBeDefined();
      if (named) yield* check(NodePath.join(env.paths.versions, named.id));
    }
  }
  const found = yield* findYoyo.pipe(Effect.provide(env.hostLayer()));
  expect(found.kind).toBe(
    skillLinks.some(({ content }) => content.startsWith(env.paths.versions + "/")) ? "own" : "none",
  );
  if (found.kind === "own") yield* check(found.root);
});

const modes = [
  { id: "YB-04", mode: "fresh" },
  { id: "YB-04", mode: "update" },
  { id: "YB-04", mode: "migration" },
  { id: "YB-06", mode: "uninstall" },
] as const;

/** Ends one run before its step number `index` and starts the next one. False if it has fewer. */
const recovers = Effect.fn("SetupFixture.recovers")(function* (
  mode: (typeof modes)[number]["mode"],
  index: number,
) {
  const env = yield* setupFixture();
  if (mode === "update" || mode === "uninstall") yield* env.install();
  const t3Home = mode === "migration" ? (yield* seedManual(env)).t3Home : env.config.t3Home;
  const next = mode === "update" ? yield* env.update : env.payload;
  const host = {
    bundlePath: next.bundle,
    pid: 90_001,
    isProcessRunning: (pid: number) => pid === 90_001,
  };
  const paused = yield* Deferred.make<string>();
  const services = yield* cutServices(index, paused).pipe(Effect.provide(env.layer));
  const run = Setup.pipe(
    Effect.flatMap((setup) =>
      mode === "uninstall"
        ? setup.uninstall({ load: false }).pipe(Effect.asVoid)
        : setup.install({ load: false }).pipe(Effect.asVoid),
    ),
    Effect.provide(env.setup(host, env.launch, services)),
  );
  const pending = yield* Effect.forkDetach(run);
  const arrived = yield* Effect.raceFirst(
    Deferred.await(paused).pipe(Effect.as(true)),
    Fiber.join(pending).pipe(Effect.as(false)),
  );
  if (!arrived) {
    if (mode === "uninstall") yield* absent(env.paths.plist);
    else yield* installedState(env, next, t3Home);
    return false;
  }
  if (mode !== "uninstall") {
    yield* invariant(env, [env.payload, next]);
    yield* env.install({ load: false }, { ...host, pid: 90_002, isProcessRunning: () => false });
    yield* installedState(env, next, t3Home);
  } else {
    yield* recoverUninstall(env, next.id);
    yield* absent(env.paths.plist);
    yield* absent(env.paths.root);
  }
  return true;
}, Effect.scoped);

/** Each cut has a home of its own, so several can run at once. */
const PARALLEL_CUTS = 4;

/** Two halves, so that a slow machine stays below the time limit of one test. */
const halves = modes.flatMap((entry) => [
  { ...entry, half: "odd", start: 1 },
  { ...entry, half: "even", start: 2 },
]);

it.live.each(halves)("$id recovers $mode before every $half step", ({ mode, start }) =>
  Effect.gen(function* () {
    const handlers = process.listeners("SIGHUP");
    let cuts = 0;
    for (let first = start, isLast = false; !isLast; first += 2 * PARALLEL_CUTS) {
      const results = yield* Effect.forEach(
        Array.from({ length: PARALLEL_CUTS }, (_, offset) => first + 2 * offset),
        (index) => recovers(mode, index),
        { concurrency: "unbounded" },
      );
      cuts += results.filter(Boolean).length;
      isLast = results.includes(false);
      // A run that ended at its cut never takes away its listener.
      process.removeAllListeners("SIGHUP");
      for (const listener of handlers) process.on("SIGHUP", listener);
    }
    expect(cuts).toBeGreaterThan(0);
  }),
);

const displacedAgent = Effect.fn("SetupFixture.displacedAgent")(function* (env: SetupFixture) {
  const reached = yield* Deferred.make<void>();
  const resume = yield* Deferred.make<void>();
  const loaded = yield* Deferred.make<boolean>();
  const launch = LaunchControl.of({
    ...env.launch,
    load: () =>
      Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Deferred.await(resume)),
        Effect.andThen(Deferred.succeed(loaded, true)),
        Effect.asVoid,
      ),
  });
  return { reached, resume, loaded, launch };
});

it.live("YB-04 recovers a committed plist when launch stopped before bootstrap", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    const { reached, launch } = yield* displacedAgent(env);
    const install = Setup.pipe(
      Effect.flatMap((setup) => setup.install({ load: true })),
      Effect.provide(env.setup({}, launch)),
    );
    const pending = yield* Effect.forkDetach(install);
    expect(
      yield* Effect.raceFirst(
        Deferred.await(reached).pipe(Effect.as(true)),
        Fiber.join(pending).pipe(Effect.as(false)),
      ),
    ).toBe(true);
    yield* invariant(env, [env.payload]);
    yield* installedState(env);
    yield* env.install({ load: true }, { pid: 90_002, isProcessRunning: () => false });
    yield* installedState(env);
    expect(env.events).toEqual([env.paths.plist]);
  }),
);

it.live("YB-11 rolls back a failed load even when the requested T3 home changes", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install({ load: true });
    yield* installedState(env);
    const next = yield* env.update;
    const before = yield* snapshot(env.home);
    let calls = 0;
    const launch = LaunchControl.of({
      ...env.launch,
      load: (plist) =>
        Effect.suspend(() =>
          ++calls === 1
            ? Effect.fail(
                new LaunchControlError({ operation: "load", cause: "fixture rejected bootstrap" }),
              )
            : env.launch.load(plist),
        ),
    });
    const attempt = Setup.pipe(
      Effect.flatMap((setup) =>
        setup.install({ load: true, t3Home: NodePath.join(env.home, "other-t3") }),
      ),
      Effect.provide(env.setup({ bundlePath: next.bundle }, launch)),
    );
    yield* refusal(attempt, "launch_failed");
    expect(calls).toBe(2);
    expect(yield* launch.isLoaded).toBe(true);
    const newFolder = NodePath.relative(env.home, NodePath.join(env.paths.versions, next.id));
    expect((yield* snapshot(env.home)).filter(({ path }) => !path.startsWith(newFolder))).toEqual(
      before,
    );
    yield* installedState(env);
  }),
);

it.live("YB-11 completes the switch despite SIGHUP and a requested fiber interrupt", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    const { reached, resume, launch, loaded } = yield* displacedAgent(env);
    const count = process.listenerCount("SIGHUP");
    const pending = yield* Effect.forkDetach(
      Setup.pipe(
        Effect.flatMap((setup) => setup.install({ load: true })),
        Effect.provide(env.setup({}, launch)),
      ),
    );
    try {
      expect(
        yield* Effect.raceFirst(
          Deferred.await(reached).pipe(Effect.as(true)),
          Fiber.join(pending).pipe(Effect.as(false)),
        ),
      ).toBe(true);
      expect(process.listenerCount("SIGHUP")).toBe(count + 1);
      process.emit("SIGHUP", "SIGHUP");
      yield* Effect.forkChild(Fiber.interrupt(pending), { startImmediately: true });
    } finally {
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.await(pending);
    }
    expect(yield* Deferred.isDone(loaded)).toBe(true);
    expect(process.listenerCount("SIGHUP")).toBe(count);
    yield* installedState(env);
  }),
);

it.live("YB-13 rejects a parallel setup and takes over a stale lock", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    const { reached, resume, launch } = yield* displacedAgent(env);
    const pending = yield* Effect.forkDetach(
      Setup.pipe(
        Effect.flatMap((setup) => setup.install({ load: true })),
        Effect.provide(env.setup({}, launch)),
      ),
    );
    try {
      expect(
        yield* Effect.raceFirst(
          Deferred.await(reached).pipe(Effect.as(true)),
          Fiber.join(pending).pipe(Effect.as(false)),
        ),
      ).toBe(true);
      yield* refusal(env.install(), "already_running");
    } finally {
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.join(pending);
    }
    const shaped = JSON.stringify({ path: "my own", thumbprint: "notes" });
    for (const [file, text] of [
      [env.paths.published, shaped],
      [NodePath.join(env.frontend, ENDPOINT_FILE_NAME), shaped],
      [NodePath.join(env.paths.versions, env.payload.id, "config.json"), `{"python":"notes"}`],
      [env.paths.lock, "my own notes\n"],
    ] as const) {
      yield* put(file, text, 0o600);
      const before = yield* snapshot(env.home);
      yield* refusal(env.install(), "foreign_file", file);
      expect(yield* snapshot(env.home)).toEqual(before);
      if (file === env.paths.lock) {
        // As if it came after the first look.
        const late = withSetupLock(Effect.void).pipe(Effect.provide(env.hostLayer()));
        yield* refusal(late, "foreign_file", file);
        expect(yield* snapshot(env.home)).toEqual(before);
      }
      yield* remove(file);
    }
    yield* put(env.paths.lock, "90001\n", 0o600);
    yield* env.install();
    yield* installedState(env);
    yield* absent(env.paths.lock);
  }),
);

it.live("YB-11 restores the old switch state when replacing the plist fails", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    yield* env.install({ load: true });
    yield* installedState(env);
    const next = yield* env.update;
    const before = yield* snapshot(env.home);
    const fileSystem = yield* FileSystem.FileSystem.pipe(Effect.provide(env.layer));
    let rejected = false;
    const fs: FileSystem.FileSystem = {
      ...fileSystem,
      rename: (from, to) =>
        Effect.suspend(() => {
          if (rejected || to !== env.paths.plist) return fileSystem.rename(from, to);
          rejected = true;
          return Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "rename",
              pathOrDescriptor: to,
            }),
          );
        }),
    };
    yield* refusal(
      Setup.pipe(
        Effect.flatMap((setup) =>
          setup.install({ load: true, t3Home: NodePath.join(env.home, "other-t3") }),
        ),
        Effect.provide(
          env.setup(
            { bundlePath: next.bundle },
            env.launch,
            Layer.succeed(FileSystem.FileSystem, fs),
          ),
        ),
      ),
      "file_error",
      env.paths.plist,
    );
    expect(rejected).toBe(true);
    expect(env.events).toEqual([env.paths.plist]);
    const newFolder = NodePath.relative(env.home, NodePath.join(env.paths.versions, next.id));
    expect((yield* snapshot(env.home)).filter(({ path }) => !path.startsWith(newFolder))).toEqual(
      before,
    );
    yield* installedState(env);
  }),
);
