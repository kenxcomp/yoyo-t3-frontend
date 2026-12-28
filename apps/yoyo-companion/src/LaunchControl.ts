import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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
