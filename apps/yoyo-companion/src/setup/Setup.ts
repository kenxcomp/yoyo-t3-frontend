import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type { CompanionHost } from "../CompanionHost.ts";
import type { LaunchControl } from "../LaunchControl.ts";
import type { FoundYoyo } from "./findYoyo.ts";
import type { SetupError } from "./SetupError.ts";

export interface InstallReport {
  /** The ID of the payload that is active now. */
  readonly version: string;
  readonly yoyo: Extract<FoundYoyo, { readonly kind: "foreign" | "own" }>;
  /** Whether a skill link was made, moved or removed. Agent sessions then need a restart. */
  readonly skillsChanged: boolean;
}

export interface UninstallReport {
  /** Entries in our folders that we did not write. They stay. */
  readonly foreignFiles: ReadonlyArray<string>;
  /** Version folders that a running process still uses. They stay until the next run. */
  readonly usedVersions: ReadonlyArray<string>;
  /** The bridge copy of the setup by hand, if there is one. It stays. */
  readonly manualBridge: string | null;
}

export interface SetupStatus {
  /** The version that the launch agent runs. Null if none of ours is installed. */
  readonly version: string | null;
  readonly loaded: boolean;
  /** False if the Node of the launch agent is gone. */
  readonly nodeFound: boolean;
  readonly yoyo: FoundYoyo;
  /** Whether T3 Code has a folder with this frontend selected. */
  readonly frontendSelected: boolean;
  /** Whether the payload in that folder is the installed one. Null if it has none. */
  readonly frontendIsSame: boolean | null;
}

/** `load: false` never calls `LaunchControl`, for isolated runs. */
export class Setup extends Context.Service<
  Setup,
  {
    readonly install: (input: {
      readonly t3Home?: string | undefined;
      readonly python?: string | undefined;
      readonly load: boolean;
    }) => Effect.Effect<InstallReport, SetupError>;
    readonly uninstall: (input: {
      readonly load: boolean;
    }) => Effect.Effect<UninstallReport, SetupError>;
    readonly status: Effect.Effect<SetupStatus, SetupError>;
    readonly disconnect: Effect.Effect<void, SetupError>;
  }
>()("@t3tools/yoyo-companion/setup/Setup") {}

/**
 * Changes files only through `FileSystem` and starts programs only through `ChildProcessSpawner`,
 * so a test can stop it after each single change.
 */
export const layer: Layer.Layer<
  Setup,
  never,
  | CompanionHost
  | LaunchControl
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
> = Layer.succeed(
  Setup,
  Setup.of({
    install: Effect.fn("Setup.install")(() =>
      Effect.succeed({
        version: "",
        yoyo: { kind: "own", root: "", mixedWith: null },
        skillsChanged: false,
      }),
    ),
    uninstall: Effect.fn("Setup.uninstall")(() =>
      Effect.succeed({ foreignFiles: [], usedVersions: [], manualBridge: null }),
    ),
    status: Effect.succeed({
      version: null,
      loaded: false,
      nodeFound: false,
      yoyo: { kind: "none" },
      frontendSelected: false,
      frontendIsSame: null,
    }),
    disconnect: Effect.void,
  }),
);
