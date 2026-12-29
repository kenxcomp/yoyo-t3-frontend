import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  BUNDLE_FILE_NAME,
  digestFiles,
  encodeManifest,
  MANIFEST_FILE_NAME,
  PAYLOAD_FOLDER,
  type PayloadFile,
  payloadId,
  SETUP_FILE_NAME,
  sortFiles,
  YOYO_PLUGINS,
} from "../../../apps/yoyo-companion/src/setup/payload.ts";
import { HELPER_REVISION } from "../../../packages/yoyo-link/src/companion.ts";
import { checkPackage } from "./checkPackage.ts";
import { sha256Bytes } from "./digest.ts";
import { findFiles, requireFile } from "./findFiles.ts";
import { installerFile, LICENSE_FILE, NOTICE_FILE, omissionReason, YOYO_PATH } from "./layout.ts";
import { PackageError } from "./PackageError.ts";
import { runProgram } from "./runProgram.ts";
import { fetchLockedSnapshot } from "./snapshot.ts";
import { writeArchive } from "./writeArchive.ts";
import type { YoyoLock } from "./yoyoLock.ts";

/** The size limit of the directory CLI. */
export const ARCHIVE_LIMIT_BYTES = 128 * 1024 * 1024;
/** The directory CLI reads the listing of `tar` into 1 MiB. */
const LISTING_LIMIT_BYTES = 900 * 1024;

export interface BuildPackageInput {
  /** The finished web build. */
  readonly webDist: string;
  /** The finished `companion.mjs`. */
  readonly companionBundle: string;
  /** `apps/yoyo-companion/setup.sh`. */
  readonly setupScript: string;
  readonly license: string;
  /** `NOTICE.md` of this repository, if it has one. */
  readonly notice?: string | undefined;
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

interface StagedFile extends Pick<PayloadFile, "path" | "mode"> {
  readonly source: string;
}

const fileError = (cause: unknown) => new PackageError({ reason: "file_error", cause });

/**
 * One time for all entries, between 2020 and 2024. It follows the content, because T3 Code reloads
 * a frontend only if the time or the size of `index.html` changes, and the size often does not.
 */
const entryTime = (digest: string) =>
  1_600_000_000 + (Number.parseInt(digest.slice(0, 8), 16) % 2 ** 27);

/** Everything that is released except the manifest. */
const collectFiles = Effect.fn("YoyoPackage.collectFiles")(function* (
  input: BuildPackageInput,
  snapshotFolder: string,
) {
  const path = yield* Path.Path;
  const single = [
    { path: LICENSE_FILE, mode: "0644", source: input.license },
    ...(input.notice === undefined
      ? []
      : [{ path: NOTICE_FILE, mode: "0644" as const, source: input.notice }]),
    { path: `${PAYLOAD_FOLDER}/${SETUP_FILE_NAME}`, mode: "0755", source: input.setupScript },
    { path: `${PAYLOAD_FOLDER}/${BUNDLE_FILE_NAME}`, mode: "0644", source: input.companionBundle },
  ] satisfies ReadonlyArray<StagedFile>;
  yield* Effect.forEach(single, (file) => requireFile(file.source, file.path));
  const web = (yield* findFiles(input.webDist)).filter(
    (file) =>
      file !== LICENSE_FILE && file !== NOTICE_FILE && !file.startsWith(`${PAYLOAD_FOLDER}/`),
  );
  const snapshot = yield* fetchLockedSnapshot({
    lock: input.lock,
    repository: input.yoyoRepository ?? input.lock.repository,
    folder: snapshotFolder,
  });
  const files: ReadonlyArray<StagedFile> = [
    ...web.map((file) => ({
      path: file,
      mode: "0644" as const,
      source: path.join(input.webDist, file),
    })),
    ...single,
    ...snapshot.files.map((file) => ({
      path: `${YOYO_PATH}/${file.path}`,
      mode: file.mode,
      source: path.join(snapshot.folder, file.path),
    })),
  ];
  return files.filter((file) => omissionReason(file.path) === undefined);
});

const stageFile = Effect.fn("YoyoPackage.stageFile")(function* (stage: string, file: StagedFile) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = path.join(stage, file.path);
  return yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.copyFile(file.source, target);
    yield* fs.chmod(target, Number.parseInt(file.mode, 8));
    const sha256 = sha256Bytes(yield* fs.readFile(target));
    return { path: file.path, mode: file.mode, sha256 } satisfies PayloadFile;
  }).pipe(
    Effect.mapError(
      (cause) => new PackageError({ reason: "file_error", subject: file.path, cause }),
    ),
  );
});

/** The installers check their own lists of files, so a file that was left out by mistake fails. */
const runInstallers = Effect.fn("YoyoPackage.runInstallers")(function* (
  stage: string,
  scratch: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = path.join(scratch, "home");
  const target = path.join(scratch, "skills");
  yield* fs.makeDirectory(home).pipe(Effect.mapError(fileError));
  for (const plugin of YOYO_PLUGINS) {
    const installer = path.join(stage, YOYO_PATH, installerFile(plugin));
    for (const mode of [[], ["--check"]]) {
      yield* runProgram({
        program: "bash",
        args: [installer, "--target", target, ...mode],
        cwd: scratch,
        env: { HOME: home, PYTHONDONTWRITEBYTECODE: "1" },
        reason: "installer_failed",
        subject: plugin,
      });
    }
  }
});

/** Stages, checks and packs. The builds of the web app and the companion are done before. */
export const buildPackage: (
  input: BuildPackageInput,
) => Effect.Effect<
  BuiltPackage,
  PackageError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> = Effect.fn("YoyoPackage.buildPackage")(function* (input) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scratch = yield* fs
    .makeTempDirectoryScoped({ prefix: "yoyo-package-" })
    .pipe(Effect.mapError(fileError));
  const stage = path.join(scratch, "stage");
  const snapshotFolder = path.join(scratch, "snapshot");
  yield* fs.makeDirectory(snapshotFolder).pipe(Effect.mapError(fileError));

  const files = yield* collectFiles(input, snapshotFolder);
  const staged = yield* Effect.forEach(files, (file) => stageFile(stage, file), { concurrency: 8 });
  const payload = sortFiles(
    staged
      .filter((file) => file.path.startsWith(`${PAYLOAD_FOLDER}/`))
      .map((file) => ({ ...file, path: file.path.slice(PAYLOAD_FOLDER.length + 1) })),
  );
  const id = payloadId(payload);
  const manifestPath = `${PAYLOAD_FOLDER}/${MANIFEST_FILE_NAME}`;
  const manifest = yield* Effect.try({
    try: () =>
      encodeManifest({
        schema: 1,
        id,
        appVersion: input.appVersion,
        frontendCommit: input.frontendCommit,
        yoyoCommit: input.lock.commit,
        helper: HELPER_REVISION,
        files: payload,
      }),
    catch: (cause) => new PackageError({ reason: "file_error", subject: manifestPath, cause }),
  });
  yield* fs
    .writeFileString(path.join(stage, manifestPath), `${manifest}\n`)
    .pipe(Effect.mapError(fileError));
  yield* checkPackage({ folder: stage, privatePaths: input.privatePaths });
  yield* runInstallers(stage, scratch);

  yield* fs.makeDirectory(input.outDir, { recursive: true }).pipe(Effect.mapError(fileError));
  const unfinished = yield* fs
    .makeTempDirectoryScoped({ directory: input.outDir, prefix: ".yoyo-package-" })
    .pipe(Effect.mapError(fileError));
  const name = `yoyo-t3-frontend-${input.appVersion}.tar.gz`;
  const released = sortFiles([
    ...staged,
    {
      path: manifestPath,
      mode: "0644",
      sha256: sha256Bytes(new TextEncoder().encode(`${manifest}\n`)),
    },
  ]);
  const built = yield* writeArchive({
    folder: stage,
    files: released,
    archive: path.join(unfinished, name),
    seconds: entryTime(digestFiles(released)),
    maxBytes: input.maxBytes ?? ARCHIVE_LIMIT_BYTES,
  });
  const listing = yield* runProgram({
    program: "tar",
    args: ["-tzvf", path.join(unfinished, name)],
    reason: "command_failed",
  });
  if (Buffer.byteLength(listing) > LISTING_LIMIT_BYTES) {
    return yield* new PackageError({ reason: "listing_too_long" });
  }
  const archive = path.join(input.outDir, name);
  yield* fs.rename(path.join(unfinished, name), archive).pipe(Effect.mapError(fileError));
  return { archive, ...built, id };
}, Effect.scoped);
