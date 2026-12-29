import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import { listing } from "../../testkit/payload.ts";
import { python, pythonStart, statusOf } from "../../testkit/pythonBridge.ts";
import { absent, installedState, read, seedManual, setupFixture } from "../../testkit/setup.ts";

it.live(
  "YB-10 switches the single manual agent, preserves its T3 home and retires its bridge",
  () =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const { bridge, t3Home } = yield* seedManual(env, python);
      const manualFiles = yield* Effect.promise(() => listing(env.paths.manualBridge));
      const old = yield* pythonStart(env, bridge, t3Home);
      expect((yield* statusOf(env, t3Home)).service.instanceId).toBe(old.instanceId);
      const installed = yield* env.install({ load: true });
      expect(installed.version).toBe(env.payload.id);
      yield* installedState(env, env.payload, t3Home);
      expect(yield* read(env.paths.plist)).toContain(t3Home);
      expect(env.events).toEqual([env.paths.plist]);
      yield* absent(env.paths.manualBundle);
      yield* absent(env.paths.manualConfig);
      expect(yield* Effect.promise(() => listing(env.paths.manualBridge))).toEqual(manualFiles);
      expect(yield* Effect.exit(statusOf(env, t3Home))).toMatchObject({ _tag: "Failure" });
      expect(
        (yield* Effect.promise(() =>
          listing(NodePath.join(env.home, "Library/LaunchAgents")),
        )).filter(({ type }) => type === "file"),
      ).toHaveLength(1);
    }),
);
