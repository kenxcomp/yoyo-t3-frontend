import { it } from "@effect/vitest";
import { ENDPOINT_FILE_NAME, type EndpointFile } from "@t3tools/yoyo-link/companion";
import { generateSigningKey } from "@t3tools/yoyo-link/pairing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";

import { temporaryHome } from "../testkit/home.ts";
import * as DesktopFrontend from "./DesktopFrontend.ts";
import * as EndpointPublisher from "./EndpointPublisher.ts";
import * as Installation from "./Installation.ts";
import { LaunchControl } from "./LaunchControl.ts";

const noLaunch = Effect.die("Installation with load:false called LaunchControl");
const launcher = Layer.succeed(
  LaunchControl,
  LaunchControl.of({
    isLoaded: noLaunch,
    load: Effect.fn("TestLaunch.load")(() => noLaunch),
    unload: noLaunch,
    restart: noLaunch,
  }),
);
const mode = (path: string) => Effect.promise(async () => (await NodeFSP.lstat(path)).mode & 0o777);
const read = (path: string) => Effect.promise(() => NodeFSP.readFile(path, "utf8"));
const absent = (path: string) =>
  Effect.promise(async () => expect(NodeFSP.lstat(path)).rejects.toMatchObject({ code: "ENOENT" }));
const endpoint = Effect.gen(function* () {
  return {
    schema: 1,
    port: 40200,
    publicKey: (yield* generateSigningKey()).publicKey,
  } satisfies EndpointFile;
});

it.effect("YC-13 install and uninstall repeat safely in a temporary home", () =>
  Effect.gen(function* () {
    const env = yield* temporaryHome();
    yield* Effect.gen(function* () {
      const installation = yield* Installation.Installation;
      const args = { ...env.config, load: false };
      yield* installation.install(args);
      const plist = yield* read(env.plist);
      expect(plist).toContain("com.yoyo.t3-companion");
      expect(plist).toContain(env.host.nodePath);
      expect(plist).toContain("<key>RunAtLoad</key>");
      expect(plist).toContain("<key>SuccessfulExit</key>");
      expect(plist).toContain("<key>ThrottleInterval</key>");
      expect(plist).toContain("<integer>10</integer>");
      expect(plist).toContain("Aqua");
      expect(yield* mode(env.support)).toBe(0o700);
      for (const file of ["companion.mjs", "config.json"]) {
        expect(yield* mode(NodePath.join(env.support, file))).toBe(0o600);
      }
      expect(JSON.parse(yield* read(NodePath.join(env.support, "config.json")))).toEqual(
        env.config,
      );
      expect(yield* read(NodePath.join(env.support, "companion.mjs"))).toBe(
        yield* read(env.host.bundlePath),
      );
      yield* installation.install(args);
      expect(yield* read(env.plist)).toBe(plist);
      yield* installation.uninstall({ load: false });
      yield* installation.uninstall({ load: false });
      yield* absent(env.support);
      yield* absent(env.plist);
      yield* absent(env.logDirectory);
      expect(yield* read(env.config.bridge)).toBe("# fake bridge\n");
    }).pipe(
      Effect.provide(Installation.layer.pipe(Layer.provide(Layer.merge(launcher, env.layer)))),
    );
  }),
);

it.effect.each(["foreign plist", "symlink", "non-directory"] as const)(
  "YC-13 refuses a %s without modifying it or installing files",
  (kind) =>
    Effect.gen(function* () {
      const env = yield* temporaryHome();
      const path = kind === "foreign plist" ? env.plist : env.support;
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
        if (kind === "symlink") await NodeFSP.symlink(env.config.bridge, path);
        else
          await NodeFSP.writeFile(
            path,
            "<plist><dict><key>Label</key><string>foreign.app</string></dict></plist>",
          );
      });
      const original = yield* read(path);
      yield* Effect.gen(function* () {
        const installation = yield* Installation.Installation;
        expect(
          yield* Effect.result(installation.install({ ...env.config, load: false })),
        ).toMatchObject({
          _tag: "Failure",
          failure: { reason: "foreign_file" },
        });
        expect(yield* Effect.result(installation.uninstall({ load: false }))).toMatchObject({
          _tag: "Failure",
          failure: { reason: "foreign_file" },
        });
      }).pipe(
        Effect.provide(Installation.layer.pipe(Layer.provide(Layer.merge(launcher, env.layer)))),
      );
      expect(yield* read(path)).toBe(original);
      yield* absent(kind === "foreign plist" ? env.support : env.plist);
      yield* absent(env.logDirectory);
    }),
);

it.effect("YC-14 the running publisher restores the endpoint after a frontend rebuild", () =>
  Effect.gen(function* () {
    const env = yield* temporaryHome();
    const value = yield* endpoint;
    const path = NodePath.join(env.frontend, ENDPOINT_FILE_NAME);
    const layer = EndpointPublisher.layer.pipe(
      Layer.provide(Layer.merge(env.layer, DesktopFrontend.layer.pipe(Layer.provide(env.layer)))),
    );
    yield* Effect.gen(function* () {
      const publisher = yield* EndpointPublisher.EndpointPublisher;
      yield* publisher.sync(value);
      expect(JSON.parse(yield* read(path))).toEqual(value);
      const watchPublication = Effect.acquireRelease(
        Effect.sync(() => {
          const published = Promise.withResolvers<void>();
          const watcher = NodeFS.watch(env.frontend, (_event, file) => {
            if (file !== ENDPOINT_FILE_NAME) return;
            void NodeFSP.readFile(path, "utf8").then(
              () => published.resolve(),
              () => undefined,
            );
          });
          return { watcher, published: Effect.promise(() => published.promise) };
        }),
        ({ watcher }) => Effect.sync(() => watcher.close()),
      );
      yield* rmEffect(path);
      const initial = yield* watchPublication;
      const running = yield* Effect.forkScoped(publisher.keepPublished(value));
      yield* initial.published;
      const rebuilt = yield* watchPublication;
      yield* rmEffect(path);
      yield* TestClock.adjust(60_000);
      yield* rebuilt.published;
      expect(JSON.parse(yield* read(path))).toEqual(value);
      yield* Fiber.interrupt(running);
    }).pipe(Effect.provide(layer));
  }),
);

const rmEffect = (path: string) => Effect.promise(() => NodeFSP.rm(path));

it.effect("YC-14 folder moves and retraction preserve the foreign endpoint through uninstall", () =>
  Effect.gen(function* () {
    const env = yield* temporaryHome();
    const b = NodePath.join(env.home, "frontend-b");
    const other = NodePath.join(env.home, "foreign");
    yield* env.mark(b);
    yield* env.mark(other, "other-app");
    const value = yield* endpoint;
    const foreignValue = yield* endpoint;
    const aFile = NodePath.join(env.frontend, ENDPOINT_FILE_NAME);
    const bFile = NodePath.join(b, ENDPOINT_FILE_NAME);
    const foreignFile = NodePath.join(other, ENDPOINT_FILE_NAME);
    const save = (path: string, entry: EndpointFile) =>
      Effect.promise(() => NodeFSP.writeFile(path, JSON.stringify(entry)));
    const publisherLayer = EndpointPublisher.layer.pipe(
      Layer.provide(Layer.merge(env.layer, DesktopFrontend.layer.pipe(Layer.provide(env.layer)))),
    );
    const installLayer = Installation.layer.pipe(Layer.provide(Layer.merge(launcher, env.layer)));
    yield* Effect.gen(function* () {
      const installation = yield* Installation.Installation;
      yield* installation.install({ ...env.config, load: false });
      const publisher = yield* EndpointPublisher.EndpointPublisher;
      yield* publisher.sync(value);
      expect(JSON.parse(yield* read(aFile))).toEqual(value);
      yield* env.select(b);
      yield* publisher.sync(value);
      yield* absent(aFile);
      expect(JSON.parse(yield* read(bFile))).toEqual(value);
      yield* save(bFile, foreignValue);
      yield* EndpointPublisher.retractEndpoint;
      expect(JSON.parse(yield* read(bFile))).toEqual(foreignValue);
      yield* publisher.sync(value);
      expect(JSON.parse(yield* read(bFile))).toEqual(value);
      yield* env.select(other);
      yield* publisher.sync(value);
      yield* absent(foreignFile);
      yield* save(foreignFile, foreignValue);
      yield* publisher.sync(value);
      expect(JSON.parse(yield* read(foreignFile))).toEqual(foreignValue);
      yield* env.select(b);
      yield* publisher.sync(value);
    }).pipe(Effect.provide(Layer.mergeAll(publisherLayer, installLayer, env.layer)));
    yield* Effect.gen(function* () {
      const installation = yield* Installation.Installation;
      yield* installation.uninstall({ load: false });
    }).pipe(Effect.provide(installLayer));
    yield* absent(aFile);
    yield* absent(bFile);
    yield* absent(env.support);
    expect(JSON.parse(yield* read(foreignFile))).toEqual(foreignValue);
  }),
);
