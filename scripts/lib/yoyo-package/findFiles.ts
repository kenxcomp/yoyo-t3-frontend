import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import { PackageError } from "./PackageError.ts";

const failAs = (subject: string) => (cause: PlatformError.PlatformError) =>
  new PackageError({
    reason: cause.reason._tag === "NotFound" ? "file_missing" : "file_error",
    subject,
    cause,
  });

/** Refuses everything but a regular file. */
export const requireFile = Effect.fn("YoyoPackage.requireFile")(function* (
  source: string,
  subject: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { type } = yield* fs.lstat(source).pipe(Effect.mapError(failAs(subject)));
  if (type === "File") return;
  return yield* new PackageError({
    reason: type === "SymbolicLink" ? "symlink" : "special_file",
    subject,
  });
});

/** Paths of all files below `folder`, relative and sorted. Follows no link and refuses each one. */
export const findFiles = Effect.fn("YoyoPackage.findFiles")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files: Array<string> = [];
  const folders = [""];
  for (let current = folders.pop(); current !== undefined; current = folders.pop()) {
    const subject = current === "" ? "." : current;
    const { type } = yield* fs
      .lstat(path.join(folder, current))
      .pipe(Effect.mapError(failAs(subject)));
    if (type === "Directory") {
      const names = yield* fs
        .readDirectory(path.join(folder, current))
        .pipe(Effect.mapError(failAs(subject)));
      folders.push(...names.map((name) => (current === "" ? name : `${current}/${name}`)));
    } else if (type === "File") {
      files.push(current);
    } else {
      return yield* new PackageError({
        reason: type === "SymbolicLink" ? "symlink" : "special_file",
        subject,
      });
    }
  }
  return files.toSorted();
});
