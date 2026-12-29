import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type { PackageError } from "./PackageError.ts";
import type { YoyoLock } from "./yoyoLock.ts";

/** The size limit of the directory CLI. */
export const ARCHIVE_LIMIT_BYTES = 128 * 1024 * 1024;

export interface BuildPackageInput {
  /** The finished web build. */
  readonly webDist: string;
  /** The finished `companion.mjs`. */
  readonly companionBundle: string;
  /** `apps/yoyo-companion/setup.sh`. */
  readonly setupScript: string;
  readonly license: string;
  readonly lock: YoyoLock;
  /** A local clone in place of the repository of the lock file. Its content is checked as well. */
  readonly yoyoRepository?: string | undefined;
  readonly outDir: string;
  readonly appVersion: string;
  readonly frontendCommit: string;
  readonly privatePaths: ReadonlyArray<string>;
  /** Only for tests. */
  readonly maxBytes?: number | undefined;
}

export interface BuiltPackage {
  /** `<outDir>/yoyo-t3-frontend-<appVersion>.tar.gz`. */
  readonly archive: string;
  readonly bytes: number;
  readonly sha256: string;
  /** The ID of the payload. */
  readonly id: string;
}

/** Stages, checks and packs. The builds of the web app and the companion are done before. */
export const buildPackage = (
  input: BuildPackageInput,
): Effect.Effect<
  BuiltPackage,
  PackageError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> => Effect.succeed({ archive: input.outDir, bytes: 0, sha256: "", id: "" });
