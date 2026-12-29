import { BridgeService } from "@t3tools/yoyo-link/bridge";
import { UnavailableReason } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";

import { runCommand } from "./command.ts";
import { CompanionConfig } from "./CompanionConfig.ts";
import { CompanionHost } from "./CompanionHost.ts";
import { findYoyo } from "./setup/findYoyo.ts";

export class BridgeUnavailable extends Schema.TaggedError<BridgeUnavailable>()(
  "BridgeUnavailable",
  { reason: UnavailableReason, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `The bridge is not available (${this.reason}).`;
  }
}

const BRIDGE_SCRIPT = "scripts/t3-native-bridge.py";

/** Runs the bridge's own `start` command. */
export class BridgeStarter extends Context.Service<
  BridgeStarter,
  { readonly start: Effect.Effect<BridgeService, BridgeUnavailable> }
>()("@t3tools/yoyo-companion/BridgeStarter") {}

const StartReply = Schema.Union([
  Schema.Struct({
    outcome: Schema.Literals(["started", "already_running", "replaced"]),
    service: BridgeService,
  }),
  Schema.Struct({ outcome: Schema.Literals(["busy", "draining"]) }),
  Schema.Struct({ outcome: Schema.Literal("failed"), reason: Schema.String }),
]);
const decodeReply = Schema.decodeUnknownOption(Schema.fromJsonString(StartReply));

const make = Effect.gen(function* () {
  const config = yield* CompanionConfig;
  const host = yield* CompanionHost;
  const path = yield* Path.Path;
  const services = yield* Effect.context<
    CompanionHost | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();

  const start = Effect.fn("BridgeStarter.start")(function* () {
    const yoyo = yield* findYoyo.pipe(
      Effect.mapError((cause) => new BridgeUnavailable({ reason: "bridge_missing", cause })),
    );
    if (yoyo.kind !== "foreign" && yoyo.kind !== "own") {
      return yield* new BridgeUnavailable({ reason: "bridge_missing" });
    }
    const { stdout } = yield* runCommand({
      program: "t3-native-bridge",
      command: config.python,
      args: ["-B", path.join(yoyo.root, BRIDGE_SCRIPT), "start"],
      env: {
        HOME: host.home,
        T3CODE_HOME: config.t3Home,
        // Yoyo can be the user's own installation, and Python must leave no cache in it.
        PYTHONDONTWRITEBYTECODE: "1",
      },
      timeout: "45 seconds",
    }).pipe(Effect.mapError((cause) => new BridgeUnavailable({ reason: "bridge_failed", cause })));
    const reply = decodeReply(stdout);
    if (Option.isNone(reply)) return yield* new BridgeUnavailable({ reason: "bridge_failed" });
    if ("service" in reply.value) return reply.value.service;
    if (reply.value.outcome === "busy") {
      return yield* new BridgeUnavailable({ reason: "bridge_busy" });
    }
    const unsafe = "reason" in reply.value && reply.value.reason === "runtime_directory_unsafe";
    return yield* new BridgeUnavailable({ reason: unsafe ? "discovery_invalid" : "bridge_failed" });
  }, Effect.provideContext(services));

  return BridgeStarter.of({ start: start() });
});

export const layer = Layer.effect(BridgeStarter, make);
