import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";

import { CommandError, runCommand } from "./command.ts";
import { CompanionHost } from "./CompanionHost.ts";

export const LAUNCH_AGENT_LABEL = "com.yoyo.t3-companion";

export class LaunchControlError extends Schema.TaggedError<LaunchControlError>()(
  "LaunchControlError",
  { operation: Schema.Literals(["load", "unload", "restart", "status"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return `launchctl could not ${this.operation} the companion.`;
  }
}

/** `launchctl` for our one label in the login session of the user. */
export class LaunchControl extends Context.Service<
  LaunchControl,
  {
    readonly isLoaded: Effect.Effect<boolean, LaunchControlError>;
    /** Ends a loaded agent first, so a repeat runs the new files. */
    readonly load: (plistPath: string) => Effect.Effect<void, LaunchControlError>;
    /** Succeeds if nothing is loaded. */
    readonly unload: Effect.Effect<void, LaunchControlError>;
    readonly restart: Effect.Effect<void, LaunchControlError>;
  }
>()("@t3tools/yoyo-companion/LaunchControl") {}

/** The exit code of `launchctl print` for a service that is not loaded. */
const NOT_LOADED = 113;

const make = Effect.gen(function* () {
  const host = yield* CompanionHost;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const domain = `gui/${host.uid}`;
  const service = `${domain}/${LAUNCH_AGENT_LABEL}`;

  const launchctl = Effect.fn("LaunchControl.launchctl")(
    function* (operation: LaunchControlError["operation"], args: ReadonlyArray<string>) {
      const { exitCode } = yield* runCommand({
        program: "launchctl",
        command: "/bin/launchctl",
        args,
        timeout: "30 seconds",
      }).pipe(Effect.mapError((cause) => new LaunchControlError({ operation, cause })));
      return exitCode;
    },
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );
  const refused = (operation: LaunchControlError["operation"], exitCode: number) =>
    new LaunchControlError({
      operation,
      cause: new CommandError({ program: "launchctl", stage: "exit", exitCode }),
    });
  const required = Effect.fnUntraced(function* (
    operation: LaunchControlError["operation"],
    args: ReadonlyArray<string>,
  ) {
    const exitCode = yield* launchctl(operation, args);
    if (exitCode !== 0) return yield* refused(operation, exitCode);
  });
  const loadedFor = Effect.fnUntraced(function* (operation: LaunchControlError["operation"]) {
    const exitCode = yield* launchctl(operation, ["print", service]);
    if (exitCode !== 0 && exitCode !== NOT_LOADED) return yield* refused(operation, exitCode);
    return exitCode === 0;
  });

  const load = Effect.fn("LaunchControl.load")(function* (plistPath: string) {
    // As in the server's boot service: `--wait` prevents a bootstrap that races the old process,
    // and `enable` clears a stored `launchctl disable`. Both may fail for an agent that is new.
    yield* launchctl("load", ["bootout", "--wait", service]);
    yield* launchctl("load", ["enable", service]);
    yield* required("load", ["bootstrap", domain, plistPath]);
  });
  const unload = Effect.fn("LaunchControl.unload")(function* () {
    if (!(yield* loadedFor("unload"))) return;
    yield* required("unload", ["bootout", "--wait", service]);
  });

  return LaunchControl.of({
    isLoaded: loadedFor("status"),
    load,
    unload: unload(),
    restart: required("restart", ["kickstart", "-k", service]),
  });
});

export const layer = Layer.effect(LaunchControl, make);
