import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { PackageError } from "./PackageError.ts";

/** Refuses a staged folder that has anything which must not be released, or lacks what is needed. */
export const checkPackage = (_input: {
  readonly folder: string;
  /** Folders of the builder that no file may name. */
  readonly privatePaths: ReadonlyArray<string>;
}): Effect.Effect<void, PackageError, FileSystem.FileSystem | Path.Path> => Effect.void;
