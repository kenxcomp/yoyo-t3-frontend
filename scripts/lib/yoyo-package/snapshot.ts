import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  digestFiles,
  type PayloadFile,
  sortFiles,
} from "../../../apps/yoyo-companion/src/setup/payload.ts";
import { BRIDGE_CONTRACT_VERSION } from "../../../packages/yoyo-link/src/bridge.ts";
import { sha256Bytes } from "./digest.ts";
import { BRIDGE_CONTRACT_FILE, LICENSE_FILE, readBridgeContract, YOYO_PATH } from "./layout.ts";
import { PackageError } from "./PackageError.ts";
import { runProgram } from "./runProgram.ts";
import type { YoyoLock } from "./yoyoLock.ts";

export interface Snapshot {
  readonly folder: string;
  /** All files of `plugins/` and the licence, relative to `folder`. */
  readonly files: ReadonlyArray<PayloadFile>;
  readonly digest: string;
}

const inPackage = (path: string) => `${YOYO_PATH}/${path}`;

const FILE_MODES: Readonly<Record<string, PayloadFile["mode"]>> = {
  "100644": "0644",
  "100755": "0755",
};

/** Git itself proves that the content belongs to the commit, whatever repository it comes from. */
const fetchFiles = Effect.fn("YoyoPackage.fetchFiles")(function* (input: {
  readonly repository: string;
  readonly commit: string;
  /** An empty folder that is only for this snapshot. */
  readonly folder: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repository = path.join(input.folder, "repository");
  const archive = path.join(input.folder, "snapshot.tar");
  const folder = path.join(input.folder, "files");
  const git = (args: ReadonlyArray<string>) =>
    runProgram({
      program: "git",
      args: [`--git-dir=${repository}`, ...args],
      env: { GIT_TERMINAL_PROMPT: "0" },
      reason: "snapshot_unavailable",
      subject: input.commit,
    });
  const content = [input.commit, "--", "plugins", LICENSE_FILE];
  yield* git(["init", "--quiet", "--bare", "--template="]);
  yield* git(["fetch", "--quiet", "--depth=1", "--no-tags", "--", input.repository, input.commit]);

  const listing = yield* git(["ls-tree", "-r", "-z", "--full-tree", ...content]);
  const entries: Array<{ readonly path: string; readonly mode: PayloadFile["mode"] }> = [];
  for (const line of listing.split("\0").filter((entry) => entry !== "")) {
    const separator = line.indexOf("\t");
    const file = line.slice(separator + 1);
    const gitMode = line.slice(0, line.indexOf(" "));
    const mode = FILE_MODES[gitMode];
    if (mode === undefined) {
      return yield* new PackageError({
        reason: gitMode === "120000" ? "symlink" : "special_file",
        subject: inPackage(file),
      });
    }
    entries.push({ path: file, mode });
  }
  for (const required of [LICENSE_FILE, BRIDGE_CONTRACT_FILE]) {
    if (!entries.some((entry) => entry.path === required)) {
      return yield* new PackageError({ reason: "file_missing", subject: inPackage(required) });
    }
  }

  // The user's settings must not change the line ends.
  const exact = ["-c", "core.autocrlf=false", "-c", "core.eol=lf"];
  yield* git([...exact, "archive", "--format=tar", `--output=${archive}`, ...content]);
  yield* fs
    .makeDirectory(folder)
    .pipe(Effect.mapError((cause) => new PackageError({ reason: "file_error", cause })));
  yield* runProgram({
    program: "tar",
    args: ["-xf", archive, "-C", folder],
    reason: "command_failed",
  });
  const files = yield* Effect.forEach(
    entries,
    (entry) =>
      fs.readFile(path.join(folder, entry.path)).pipe(
        Effect.mapError(
          (cause) =>
            new PackageError({ reason: "file_missing", subject: inPackage(entry.path), cause }),
        ),
        Effect.map((bytes) => ({ ...entry, sha256: sha256Bytes(bytes) })),
      ),
    { concurrency: 8 },
  );
  return { folder, files: sortFiles(files), digest: digestFiles(files) } satisfies Snapshot;
});

const requireContract = Effect.fn("YoyoPackage.requireContract")(function* (snapshot: Snapshot) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = yield* fs.readFileString(path.join(snapshot.folder, BRIDGE_CONTRACT_FILE)).pipe(
    Effect.mapError(
      (cause) =>
        new PackageError({
          reason: "file_error",
          subject: inPackage(BRIDGE_CONTRACT_FILE),
          cause,
        }),
    ),
  );
  if (readBridgeContract(source) !== BRIDGE_CONTRACT_VERSION) {
    return yield* new PackageError({
      reason: "contract_mismatch",
      subject: inPackage(BRIDGE_CONTRACT_FILE),
    });
  }
});

/** The commit of the lock file, with exactly the content that the lock file names. */
export const fetchLockedSnapshot = Effect.fn("YoyoPackage.fetchLockedSnapshot")(function* (input: {
  readonly lock: YoyoLock;
  readonly repository: string;
  readonly folder: string;
}) {
  const snapshot = yield* fetchFiles({ ...input, commit: input.lock.commit });
  if (snapshot.digest !== input.lock.digest) {
    return yield* new PackageError({
      reason: "snapshot_changed",
      subject: `expected ${input.lock.digest}, found ${snapshot.digest}`,
    });
  }
  yield* requireContract(snapshot);
  return snapshot;
});

/** The content of the lock file for another commit. */
export const makeLock = Effect.fn("YoyoPackage.makeLock")(function* (input: {
  readonly lock: YoyoLock;
  readonly repository: string;
  readonly commit: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs
    .makeTempDirectoryScoped({ prefix: "yoyo-lock-" })
    .pipe(Effect.mapError((cause) => new PackageError({ reason: "file_error", cause })));
  const snapshot = yield* fetchFiles({ ...input, folder });
  yield* requireContract(snapshot);
  return {
    repository: input.lock.repository,
    commit: input.commit,
    digest: snapshot.digest,
  } satisfies YoyoLock;
}, Effect.scoped);
