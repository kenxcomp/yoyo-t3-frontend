import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import { Command, Flag } from "effect/cli";

import packageJson from "../package.json" with { type: "json" };
import * as CompanionHost from "./CompanionHost.ts";
import * as Installation from "./Installation.ts";
import * as LaunchControl from "./LaunchControl.ts";
import { serve } from "./serve.ts";

const load = Flag.Boolean("load").pipe(
  Flag.withDescription("Load or unload the launch agent. --no-load only changes the files."),
  Flag.withDefault(true),
);

const install = Command.make(
  "install",
  {
    bridge: Flag.String("bridge").pipe(
      Flag.withDescription("Path of t3-native-bridge.py in the installed Yoyo plugin."),
    ),
    t3Home: Flag.String("t3-home").pipe(
      Flag.withDescription("The T3 Code home. The default is ~/.t3."),
      Flag.optional,
    ),
    python: Flag.String("python").pipe(
      Flag.withDescription("The Python 3 that runs the bridge."),
      Flag.optional,
    ),
    load,
  },
  Effect.fn("Companion.install")(function* (input) {
    const installation = yield* Installation.Installation;
    yield* installation.install({
      bridge: input.bridge,
      t3Home: Option.getOrUndefined(input.t3Home),
      python: Option.getOrUndefined(input.python),
      load: input.load,
    });
    yield* Console.log(
      input.load
        ? "The companion is installed and starts at login."
        : "The files of the companion are installed. The launch agent is not loaded.",
    );
  }),
).pipe(Command.withDescription("Install or update the companion, and start it at login."));

const uninstall = Command.make(
  "uninstall",
  { load },
  Effect.fn("Companion.uninstall")(function* (input) {
    const installation = yield* Installation.Installation;
    yield* installation.uninstall(input);
    yield* Console.log("The companion is removed.");
  }),
).pipe(Command.withDescription("Stop the companion and remove everything that it installed."));

const yesOrNo = (value: boolean) => (value ? "yes" : "no");
const status = Command.make(
  "status",
  {},
  Effect.fn("Companion.status")(function* () {
    const installation = yield* Installation.Installation;
    const found = yield* installation.status;
    yield* Console.log(
      [
        `Installed: ${yesOrNo(found.installed)}`,
        `Launch agent loaded: ${yesOrNo(found.loaded)}`,
        `Node found: ${yesOrNo(found.nodeFound)}`,
        `Bridge found: ${yesOrNo(found.bridgeFound)}`,
        `Yoyo frontend selected in T3 Code: ${yesOrNo(found.frontendFound)}`,
      ].join("\n"),
    );
  }),
).pipe(Command.withDescription("Show what is installed and what is missing."));

const disconnect = Command.make(
  "disconnect",
  {},
  Effect.fn("Companion.disconnect")(function* () {
    const installation = yield* Installation.Installation;
    yield* installation.disconnect;
    yield* Console.log("All windows are disconnected. Each one needs a new approval.");
  }),
).pipe(Command.withDescription("Restart the companion, which ends every approval."));

const serveCommand = Command.make("serve", {}, () => serve).pipe(
  Command.withDescription("Run the companion. The launch agent does this."),
);

const layerProgram = Installation.layer.pipe(
  Layer.provide(LaunchControl.layer),
  Layer.provideMerge(CompanionHost.layer(import.meta.filename)),
  Layer.provideMerge(NodeServices.layer),
);

const program = Command.make("yoyo-companion").pipe(
  Command.withDescription("Connects T3 Code windows on this Mac to the Yoyo bridge."),
  Command.withSubcommands([install, uninstall, status, disconnect, serveCommand]),
  Command.run({ version: packageJson.version }),
  Effect.catchTags({
    InstallationError: (error) =>
      Console.error(error.message).pipe(
        Effect.andThen(
          Effect.sync(() => {
            process.exitCode = 1;
          }),
        ),
      ),
  }),
  Effect.provide(layerProgram),
);

/** A signal is a deliberate end. With another exit code launchd would start the companion again. */
const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return onExit(0);
  Runtime.defaultTeardown(exit, onExit);
};

NodeRuntime.runMain(program, { teardown });
