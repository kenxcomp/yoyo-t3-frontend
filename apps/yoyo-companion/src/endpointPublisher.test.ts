import { it } from "@effect/vitest";
import { EndpointFile as EndpointFileSchema, HELPER_REVISION } from "@t3tools/yoyo-link/companion";
import * as Schema from "effect/Schema";
import * as ApprovalDialog from "./ApprovalDialog.ts";
import * as BridgeControl from "./BridgeControl.ts";
import * as BridgeStarter from "./BridgeStarter.ts";
import * as SessionServer from "./SessionServer.ts";
import { ENDPOINT_FILE_NAME, type EndpointFile } from "@t3tools/yoyo-link/companion";
import { generateSigningKey } from "@t3tools/yoyo-link/pairing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";

import { temporaryHome } from "../testkit/home.ts";
import { inbox } from "../testkit/inbox.ts";
import * as DesktopFrontend from "./DesktopFrontend.ts";
import * as EndpointPublisher from "./EndpointPublisher.ts";
import { installedPaths } from "./installedPaths.ts";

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

it.effect("YC-14 the running publisher restores the endpoint after a frontend rebuild", () => {
  const events = inbox<unknown>();
  const eventLogger = Logger.make(({ message }) => events.push(message));
  // macOS can lose a file event while another watch starts, and then the 60-second pass repairs it.
  const published = Effect.gen(function* () {
    expect(yield* events.take).toEqual(["endpoint_published"]);
  }).pipe(
    Effect.raceFirst(
      Effect.forever(TestClock.adjust("60 seconds").pipe(Effect.andThen(Effect.yieldNow))),
    ),
  );
  return Effect.gen(function* () {
    const env = yield* temporaryHome();
    const value = yield* endpoint;
    const path = NodePath.join(env.frontend, ENDPOINT_FILE_NAME);
    const layer = EndpointPublisher.layer.pipe(
      Layer.provide(Layer.merge(env.layer, DesktopFrontend.layer.pipe(Layer.provide(env.layer)))),
    );
    yield* Effect.gen(function* () {
      const publisher = yield* EndpointPublisher.EndpointPublisher;
      const running = yield* Effect.forkScoped(publisher.keepPublished(value));
      yield* published;
      expect(JSON.parse(yield* read(path))).toEqual(value);
      yield* rmEffect(path);
      yield* published;
      expect(JSON.parse(yield* read(path))).toEqual(value);
      yield* Fiber.interrupt(running);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(Logger.layer([eventLogger])));
});

const rmEffect = (path: string) => Effect.promise(() => NodeFSP.rm(path));

it.effect("YC-14 folder moves and retraction preserve the foreign endpoint", () =>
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
    yield* Effect.gen(function* () {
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
    }).pipe(Effect.provide(Layer.merge(publisherLayer, env.layer)));
    yield* EndpointPublisher.retractEndpoint.pipe(Effect.provide(env.layer));
    yield* absent(aFile);
    yield* absent(bFile);
    expect(JSON.parse(yield* read(foreignFile))).toEqual(foreignValue);

    // Something else at the place of the endpoint file stays.
    const publish = EndpointPublisher.EndpointPublisher.pipe(
      Effect.flatMap((publisher) => publisher.sync(value)),
      Effect.provide(publisherLayer),
    );
    const withNote = (note: string) => JSON.stringify({ ...value, note });
    for (const text of ["my notes", withNote("mine"), withNote("x".repeat(65 * 1024))]) {
      yield* Effect.promise(() => NodeFSP.writeFile(bFile, text));
      expect(yield* Effect.exit(publish)).toMatchObject({ _tag: "Failure" });
      expect((yield* read(bFile)) === text).toBe(true);
    }

    // A record that is not ours stops both, so nothing replaces or removes it.
    const { published } = installedPaths(
      env.host,
      yield* Path.Path.pipe(Effect.provide(env.layer)),
    );
    const thumbprint = "a".repeat(43);
    const retract = EndpointPublisher.retractEndpoint.pipe(Effect.provide(env.layer));
    for (const record of [
      { path: `my/${ENDPOINT_FILE_NAME}`, thumbprint },
      { path: bFile, thumbprint, note: "mine" },
    ]) {
      const notes = JSON.stringify(record);
      yield* Effect.promise(() => NodeFSP.writeFile(published, notes));
      for (const action of [retract, publish]) {
        expect(yield* Effect.exit(action)).toMatchObject({ _tag: "Failure" });
        expect(yield* read(published)).toBe(notes);
      }
    }
  }),
);

it.live("YB-15 publishes the running helper revision and accepts legacy endpoint files", () =>
  Effect.gen(function* () {
    const env = yield* temporaryHome();
    const dependencies = Layer.mergeAll(
      env.layer,
      DesktopFrontend.layer.pipe(Layer.provide(env.layer)),
      ApprovalDialog.layer.pipe(Layer.provide(env.layer)),
      BridgeControl.layer.pipe(
        Layer.provide(Layer.merge(env.layer, BridgeStarter.layer.pipe(Layer.provide(env.layer)))),
      ),
    );
    const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(EndpointFileSchema));
    yield* Effect.gen(function* () {
      const { endpoint: liveEndpoint } = yield* SessionServer.SessionServer;
      const publisher = yield* EndpointPublisher.EndpointPublisher;
      yield* publisher.sync(liveEndpoint);
      const published = yield* read(NodePath.join(env.frontend, ENDPOINT_FILE_NAME)).pipe(
        Effect.flatMap(decode),
      );

      expect(
        (yield* decode(
          JSON.stringify({
            schema: published.schema,
            port: published.port,
            publicKey: published.publicKey,
          }),
        )).helper,
      ).toBeUndefined();
      expect(published.helper).toBe(HELPER_REVISION);
    }).pipe(
      Effect.provide(
        Layer.merge(SessionServer.layer, EndpointPublisher.layer).pipe(Layer.provide(dependencies)),
      ),
    );
  }),
);
