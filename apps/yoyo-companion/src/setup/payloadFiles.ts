import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { CompanionHost } from "../CompanionHost.ts";
import { entryAt, readOwnFile, writeFileAtomically, writeNewFile } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { sha256Hex } from "../sha256.ts";
import { onPath } from "./onPath.ts";
import {
  decodeManifest,
  MANIFEST_FILE_NAME,
  type PayloadFile,
  payloadId,
  type PayloadManifest,
  YOYO_FOLDER,
  YOYO_PLUGINS,
  type YoyoPlugin,
} from "./payload.ts";
import { SetupError } from "./SetupError.ts";

/** A checked payload in memory, so nothing depends on its folder while it is written. */
export interface Payload {
  readonly manifest: PayloadManifest;
  readonly manifestText: string;
  readonly contents: ReadonlyMap<string, Uint8Array>;
}

/** Folders below the versions with this start belong to an unfinished run. */
export const UNFINISHED_PREFIX = ".new-";
const MANIFEST_LIMIT_BYTES = 4 * 1024 * 1024;
const MANIFEST_MODE = 0o644;
const modeOf = (file: PayloadFile) => Number.parseInt(file.mode, 8);

/** Null if the folder has no manifest, or one whose ID is not the one of its list. */
export const readManifest = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  return yield* readOwnFile(path.join(folder, MANIFEST_FILE_NAME), {
    maxBytes: MANIFEST_LIMIT_BYTES,
  }).pipe(
    Effect.flatMap((text) =>
      text === null
        ? Effect.succeed(null)
        : decodeManifest(text).pipe(
            Effect.map((manifest) =>
              payloadId(manifest.files) === manifest.id ? { manifest, text } : null,
            ),
          ),
    ),
    Effect.orElseSucceed(() => null),
  );
});

/** Reads the whole payload and compares it with its manifest. A lost executable bit is no damage. */
export const readPayload = Effect.fn("Payload.read")(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* readManifest(folder);
  if (found === null) return yield* new SetupError({ reason: "payload_damaged" });
  const contents = new Map<string, Uint8Array>();
  for (const file of found.manifest.files) {
    const at = path.join(folder, file.path);
    const bytes = yield* entryAt(at).pipe(
      Effect.flatMap((entry) =>
        entry?.type === "File" ? fileSystem.readFile(at) : Effect.succeed(null),
      ),
      Effect.mapError((cause) => new SetupError({ reason: "payload_damaged", cause })),
    );
    if (bytes === null || sha256Hex(bytes) !== file.sha256) {
      return yield* new SetupError({ reason: "payload_damaged" });
    }
    contents.set(file.path, bytes);
  }
  return { manifest: found.manifest, manifestText: found.text, contents } satisfies Payload;
});

/** Every folder that the files need, from the outside to the inside, without the payload itself. */
export const payloadFolders = (files: ReadonlyArray<PayloadFile>): ReadonlyArray<string> => {
  const folders = new Set<string>();
  for (const { path } of files) {
    for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1)) {
      folders.add(path.slice(0, end));
    }
  }
  return [...folders].toSorted();
};

const damagedFiles = Effect.fnUntraced(function* (folder: string, payload: Payload) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const damaged: Array<PayloadFile> = [];
  for (const file of payload.manifest.files) {
    const at = path.join(folder, file.path);
    const entry = yield* entryAt(at);
    const isIntact =
      entry?.type === "File" &&
      (entry.mode & 0o777) === modeOf(file) &&
      sha256Hex(yield* fileSystem.readFile(at)) === file.sha256;
    if (!isIntact) damaged.push(file);
  }
  return damaged;
});

/** Every content of the map belongs to a file of the manifest, so a missing one is a defect. */
const contentOf = (payload: Payload, file: PayloadFile) =>
  Effect.fromNullishOr(payload.contents.get(file.path)).pipe(Effect.orDie);

const requireIntact = Effect.fnUntraced(function* (folder: string, payload: Payload) {
  if ((yield* damagedFiles(folder, payload)).length === 0) return;
  return yield* new SetupError({ reason: "file_error", subject: folder });
});

const writeNewVersion = Effect.fnUntraced(function* (target: string, payload: Payload) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const staging = yield* fileSystem.makeTempDirectory({
    directory: path.dirname(target),
    prefix: `${UNFINISHED_PREFIX}${payload.manifest.id}-`,
  });
  yield* Effect.gen(function* () {
    for (const folder of payloadFolders(payload.manifest.files)) {
      yield* fileSystem.makeDirectory(path.join(staging, folder));
    }
    const writeOne = Effect.fnUntraced(function* (file: PayloadFile) {
      const content = yield* contentOf(payload, file);
      yield* writeNewFile(path.join(staging, file.path), content, modeOf(file));
    });
    // Each file waits for the disk, and the disk takes several together.
    yield* Effect.forEach(payload.manifest.files, writeOne, { concurrency: 16, discard: true });
    yield* writeNewFile(
      path.join(staging, MANIFEST_FILE_NAME),
      new TextEncoder().encode(payload.manifestText),
      MANIFEST_MODE,
    );
    yield* requireIntact(staging, payload);
    yield* fileSystem.rename(staging, target);
  }).pipe(
    Effect.onError(() => fileSystem.remove(staging, { recursive: true }).pipe(Effect.ignore)),
  );
});

/** Replaces only what differs, because a running coordinator can use the other files. */
const repairVersion = Effect.fnUntraced(function* (target: string, payload: Payload) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const damaged = yield* damagedFiles(target, payload);
  for (const file of damaged) {
    const at = path.join(target, file.path);
    yield* fileSystem.makeDirectory(path.dirname(at), { recursive: true });
    yield* writeFileAtomically(at, yield* contentOf(payload, file), modeOf(file));
  }
  if ((yield* readManifest(target))?.manifest.id !== payload.manifest.id) {
    const at = path.join(target, MANIFEST_FILE_NAME);
    yield* writeFileAtomically(at, payload.manifestText, MANIFEST_MODE);
  }
  if (damaged.length > 0) yield* requireIntact(target, payload);
});

/** The complete version folder of the payload. It appears in one step. */
export const ensureVersion = Effect.fn("Payload.ensureVersion")(function* (payload: Payload) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { versions } = installedPaths(yield* CompanionHost, path);
  const target = path.join(versions, payload.manifest.id);
  const write = Effect.gen(function* () {
    yield* fileSystem.makeDirectory(versions, { recursive: true });
    const isNew = (yield* entryAt(target)) === null;
    yield* isNew ? writeNewVersion(target, payload) : repairVersion(target, payload);
  });
  yield* onPath(target, write);
  return target;
});

/** Takes away what an ended run left among the versions. */
export const removeUnfinished = Effect.fn("Payload.removeUnfinished")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { versions } = installedPaths(yield* CompanionHost, path);
  if ((yield* entryAt(versions)) === null) return;
  for (const { name, type } of yield* fileSystem.readDirectoryEntries(versions)) {
    if (type !== "Directory" || !name.startsWith(UNFINISHED_PREFIX)) continue;
    yield* fileSystem.remove(path.join(versions, name), { recursive: true });
  }
});

export interface PackageSkill {
  readonly plugin: YoyoPlugin;
  readonly name: string;
}

/** The skills of the Yoyo in a payload or in a version folder. Empty if it has none. */
export const packageSkills = Effect.fnUntraced(function* (payloadFolder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const skills: Array<PackageSkill> = [];
  for (const plugin of YOYO_PLUGINS) {
    const folder = path.join(payloadFolder, YOYO_FOLDER, "plugins", plugin, "skills");
    const entries = yield* fileSystem
      .readDirectoryEntries(folder)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])));
    for (const { name, type } of entries) {
      if (type === "Directory") skills.push({ plugin, name });
    }
  }
  return skills;
});
