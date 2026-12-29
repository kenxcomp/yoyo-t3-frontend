import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Random from "effect/Random";

import { CompanionHost } from "../CompanionHost.ts";
import { PRIVATE_FILE, readOwnFile } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { onPath } from "./onPath.ts";
import { SetupError } from "./SetupError.ts";

/** The process ID and a random number. A power loss can leave a lock without its content. */
const TOKEN = /^(?:\d+(?: \d+)?\n?)?$/u;
/** The name that a run gives its token before the lock and while it takes over a stale one. */
const CLAIM = /^(\d+)-\d+$/u;

export const isLockContent = (text: string) => TOKEN.test(text);
/** Null for a name that is not the one of a claim. */
export const pidOfClaim = (lockName: string, name: string) => {
  if (!name.startsWith(`${lockName}.`)) return null;
  const pid = CLAIM.exec(name.slice(lockName.length + 1))?.[1];
  return pid === undefined ? null : Number(pid);
};

const alreadyRunning = new SetupError({ reason: "already_running" });
/** Null if it is gone. An empty lock counts as a stale one, so an unreadable one must not look so. */
const readLock = (file: string) =>
  readOwnFile(file, { maxBytes: 1024 }).pipe(Effect.orElseSucceed(() => "unreadable"));

const acquire = Effect.fn("SetupLock.acquire")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const { root, lock } = installedPaths(host, path);
  const token = `${host.pid} ${Math.abs(yield* Random.nextInt)}`;
  const own = `${lock}.${token.replace(" ", "-")}`;
  const isHeld = (text: string) => {
    const pid = Number.parseInt(text, 10);
    return Number.isInteger(pid) && host.isProcessRunning(pid);
  };

  /** A link appears together with its content, so nobody ever sees a lock without its owner. */
  const take = Effect.gen(function* () {
    yield* fileSystem.remove(own, { force: true });
    yield* fileSystem.writeFileString(own, token, { flag: "wx", mode: PRIVATE_FILE });
    return yield* fileSystem.link(own, lock).pipe(
      Effect.as(true),
      Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeed(false)),
      Effect.ensuring(fileSystem.remove(own, { force: true }).pipe(Effect.ignore)),
    );
  });
  /** Moves the lock away and looks again, because another run can have replaced it meanwhile. */
  const clearStale = Effect.gen(function* () {
    const found = yield* readOwnFile(lock, { maxBytes: 1024 });
    // It can have come after the look of `requireOurs`.
    if (found !== null && !isLockContent(found)) {
      return yield* new SetupError({ reason: "foreign_file", subject: lock });
    }
    if (found !== null && isHeld(found)) return yield* alreadyRunning;
    yield* fileSystem
      .rename(lock, own)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
    const moved = yield* readLock(own);
    if (moved === null || moved === found) return;
    yield* fileSystem.link(own, lock).pipe(Effect.ignore);
    yield* fileSystem.remove(own, { force: true });
    return yield* alreadyRunning;
  });

  yield* fileSystem.makeDirectory(root, { recursive: true });
  if (yield* take) return token;
  yield* clearStale;
  if (yield* take) return token;
  return yield* alreadyRunning;
});

/** What killed runs left beside the lock. A live run needs its claim to see that it was too late. */
const removeLeftovers = Effect.fnUntraced(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const { root, lock } = installedPaths(host, path);
  for (const { name, type } of yield* fileSystem.readDirectoryEntries(root)) {
    const pid = type === "File" ? pidOfClaim(path.basename(lock), name) : null;
    if (pid === null || host.isProcessRunning(pid)) continue;
    yield* fileSystem.remove(path.join(root, name), { force: true });
  }
});

const release = Effect.fnUntraced(function* (token: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const { root, lock } = installedPaths(yield* CompanionHost, yield* Path.Path);
  if ((yield* readLock(lock)) === token) yield* fileSystem.remove(lock, { force: true });
  if ((yield* fileSystem.readDirectory(root)).length === 0) yield* fileSystem.remove(root);
});

/** One setup at a time. A root that is empty afterwards goes with the lock. */
export const withSetupLock = Effect.fn("SetupLock.with")(function* <A, R>(
  use: Effect.Effect<A, SetupError, R>,
) {
  const { lock } = installedPaths(yield* CompanionHost, yield* Path.Path);
  return yield* Effect.acquireUseRelease(
    onPath(lock, acquire()),
    () => onPath(lock, removeLeftovers()).pipe(Effect.andThen(use)),
    (token) => release(token).pipe(Effect.ignore),
  );
});
