import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

export const PRIVATE_FOLDER = 0o700;
export const PRIVATE_FILE = 0o600;
/** Our own name, because what has it is removed without a question. */
export const TEMPORARY_SUFFIX = ".yoyo-tmp";

export class FileRefusedError extends Schema.TaggedError<FileRefusedError>()("FileRefusedError", {
  reason: Schema.Literals(["not_a_file", "not_ours", "not_private", "too_large"]),
}) {
  override get message(): string {
    return `A file was left alone (${this.reason}).`;
  }
}

const orNull = <A, R>(effect: Effect.Effect<A, PlatformError.PlatformError, R>) =>
  effect.pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));

/** What is at the path itself, without following a link. Null if nothing is there. */
export const entryAt = Effect.fnUntraced(function* (path: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* orNull(fileSystem.lstat(path));
});

export const isFileAt = Effect.fnUntraced(function* (path: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.stat(path).pipe(
    Effect.map((info) => info.type === "File"),
    Effect.orElseSucceed(() => false),
  );
});

/** Whether only this user can reach the entry. The same test as in the bridge. */
export const isPrivateTo = (info: FileSystem.File.Info, uid: number) =>
  Option.contains(info.uid, uid) && (info.mode & 0o077) === 0;

/** Reads a regular file that is no link. Null if it does not exist. */
export const readOwnFile = Effect.fnUntraced(function* (
  path: string,
  options: { readonly maxBytes: number; readonly privateTo?: number },
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const read = Effect.gen(function* () {
    const file = yield* orNull(fileSystem.open(path, { flag: "r", noFollow: true }));
    if (file === null) return null;
    const info = yield* file.stat;
    if (info.type !== "File") return yield* new FileRefusedError({ reason: "not_a_file" });
    if (options.privateTo !== undefined && !isPrivateTo(info, options.privateTo)) {
      return yield* new FileRefusedError({ reason: "not_private" });
    }
    if (Number(info.size) > options.maxBytes) {
      return yield* new FileRefusedError({ reason: "too_large" });
    }
    const bytes = yield* file.readAlloc(Math.max(1, Number(info.size)));
    return Option.match(bytes, {
      onNone: () => "",
      onSome: (data) => new TextDecoder().decode(data),
    });
  });
  return yield* Effect.scoped(read);
});

/** Writes a new file with exactly this mode, whatever the umask is, and waits until it is on disk. */
export const writeNewFile = Effect.fnUntraced(function* (
  path: string,
  data: Uint8Array,
  mode: number,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const isExact = yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fileSystem.open(path, { flag: "wx", mode });
      yield* file.writeAll(data);
      yield* file.sync;
      return ((yield* file.stat).mode & 0o777) === mode;
    }),
  );
  if (!isExact) yield* fileSystem.chmod(path, mode);
});

/** More than any of our files has, except the program and the log. */
export const SMALL_FILE = { maxBytes: 64 * 1024 };

/**
 * What shows that a file is ours: its whole text, or `listed` for a file that a manifest of ours
 * lists, which can be damaged. A text with something of somebody else in it is not ours.
 */
export type OwnershipProof =
  | "listed"
  | { readonly isOurs: (text: string) => boolean; readonly maxBytes: number };

/** What is at a path. A file that can't be read is foreign and never absent. */
export const ownershipAt = Effect.fnUntraced(function* (path: string, proof: OwnershipProof) {
  const entry = yield* entryAt(path);
  if (entry === null) return "absent";
  if (entry.type !== "File") return "foreign";
  if (proof === "listed") return "ours";
  const text = yield* readOwnFile(path, proof).pipe(Effect.orElseSucceed(() => null));
  return text !== null && proof.isOurs(text) ? "ours" : "foreign";
});

/**
 * Writes or replaces a file of ours in one step, and never writes through a link. Fails if somebody
 * else's file is there. The temporary name is fixed, so that the next write or `removeOurs` takes
 * away what a crash left.
 */
export const replaceOurs = Effect.fnUntraced(function* (
  path: string,
  data: Uint8Array | string,
  mode: number,
  proof: OwnershipProof,
) {
  if ((yield* ownershipAt(path, proof)) === "foreign") {
    return yield* new FileRefusedError({ reason: "not_ours" });
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const temporary = `${path}${TEMPORARY_SUFFIX}`;
  yield* fileSystem.remove(temporary, { force: true });
  yield* writeNewFile(
    temporary,
    typeof data === "string" ? new TextEncoder().encode(data) : data,
    mode,
  ).pipe(
    Effect.andThen(fileSystem.rename(temporary, path)),
    Effect.onError(() => fileSystem.remove(temporary, { force: true }).pipe(Effect.ignore)),
  );
});

/** Removes a file of ours. Somebody else's file stays. */
export const removeOurs = Effect.fnUntraced(function* (path: string, proof: OwnershipProof) {
  if ((yield* ownershipAt(path, proof)) === "foreign") return;
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove(`${path}${TEMPORARY_SUFFIX}`, { force: true });
  yield* fileSystem.remove(path, { force: true });
});
