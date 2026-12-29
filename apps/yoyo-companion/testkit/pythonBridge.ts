import { BridgeService } from "@t3tools/yoyo-link/bridge";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import * as BridgeStarter from "../src/BridgeStarter.ts";
import { runCommand } from "../src/command.ts";
import { CompanionConfig } from "../src/CompanionConfig.ts";
import { callControlSocket } from "../src/controlSocket.ts";
import { sha256Hex } from "../src/sha256.ts";
import type { SetupFixture } from "./setup.ts";

export const scriptAt = (root: string) => NodePath.join(root, "scripts/t3-native-bridge.py");
const decodeStart = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ service: BridgeService })),
);
const Status = Schema.Struct({
  ok: Schema.Literal(true),
  service: BridgeService,
  draining: Schema.Boolean,
});

const keep = <E>(create: Effect.Effect<BridgeService, E>) =>
  Effect.acquireRelease(create, ({ pid }) =>
    Effect.sync(() => {
      try {
        process.kill(pid, "SIGTERM");
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
      }
    }),
  );

export const python = "/usr/bin/python3";

export const starter = Effect.fn("SetupFixture.bridgeStarter")(function* (
  env: SetupFixture,
  t3Home = env.config.t3Home,
) {
  const layer = BridgeStarter.layer.pipe(
    Layer.provide(
      Layer.merge(
        env.hostLayer(),
        Layer.succeed(CompanionConfig, CompanionConfig.of({ t3Home, python })),
      ),
    ),
  );
  const context = yield* Layer.build(layer);
  const service = Context.get(context, BridgeStarter.BridgeStarter);
  return { start: () => keep(service.start) };
});

export const pythonStart = (
  env: SetupFixture,
  script: string,
  t3Home: string,
  command: "start" | "replace" = "start",
) =>
  keep(
    runCommand({
      program: "fixture bridge",
      command: python,
      args: ["-B", script, command],
      env: { HOME: env.home, T3CODE_HOME: t3Home, PYTHONDONTWRITEBYTECODE: "1" },
      timeout: "8 seconds",
    }).pipe(
      Effect.provide(env.layer),
      Effect.map(({ stdout, exitCode }) => {
        expect(exitCode).toBe(0);
        return decodeStart(stdout).service;
      }),
    ),
  );

export const statusOf = (env: SetupFixture, t3Home: string) => {
  const key = sha256Hex(t3Home).slice(0, 16);
  return callControlSocket({
    socketPath: NodePath.join(env.home, ".config/t3-workflow/native-bridge", key, "c.sock"),
    line: '{"op":"status","version":1}',
    reply: Status,
    timeout: "2 seconds",
  });
};
