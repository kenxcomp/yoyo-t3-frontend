import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { CompanionHost } from "./CompanionHost.ts";
import type { LaunchControl } from "./LaunchControl.ts";

export class InstallationError extends Schema.TaggedError<InstallationError>()(
  "InstallationError",
  {
    reason: Schema.Literals([
      "unsupported_platform",
      "bridge_not_found",
      "python_not_found",
      "bundle_not_found",
      /** Something that this command did not write is at one of its paths. */
      "foreign_file",
      "file_error",
      "launch_failed",
    ]),
    path: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The companion command failed (${this.reason})${this.path === undefined ? "" : `: ${this.path}`}.`;
  }
}

export interface InstallationStatus {
  readonly installed: boolean;
  readonly loaded: boolean;
  /** False if the Node that `install` recorded is gone. */
  readonly nodeFound: boolean;
  readonly bridgeFound: boolean;
  /** Whether T3 Code has this frontend selected as a folder. */
  readonly frontendFound: boolean;
}

/** `load: false` only writes or removes files, for isolated runs. */
export class Installation extends Context.Service<
  Installation,
  {
    readonly install: (input: {
      readonly bridge: string;
      readonly t3Home?: string | undefined;
      readonly python?: string | undefined;
      readonly load: boolean;
    }) => Effect.Effect<void, InstallationError>;
    readonly uninstall: (input: {
      readonly load: boolean;
    }) => Effect.Effect<void, InstallationError>;
    readonly status: Effect.Effect<InstallationStatus, InstallationError>;
    readonly disconnect: Effect.Effect<void, InstallationError>;
  }
>()("@t3tools/yoyo-companion/Installation") {}

export const layer: Layer.Layer<
  Installation,
  never,
  CompanionHost | LaunchControl | FileSystem.FileSystem | Path.Path
> = Layer.succeed(
  Installation,
  Installation.of({
    install: Effect.fn("Installation.install")(() => Effect.void),
    uninstall: Effect.fn("Installation.uninstall")(() => Effect.void),
    status: Effect.succeed({
      installed: false,
      loaded: false,
      nodeFound: false,
      bridgeFound: false,
      frontendFound: false,
    }),
    disconnect: Effect.void,
  }),
);
