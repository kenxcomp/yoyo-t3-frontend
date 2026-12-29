import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { CONFIG_FILE_NAME, isOwnSettings } from "../CompanionConfig.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { entryAt, readOwnFile, TEMPORARY_SUFFIX } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { onPath } from "./onPath.ts";
import { isVersionId } from "./ownPaths.ts";
import { BUNDLE_FILE_NAME, MANIFEST_FILE_NAME, SETUP_FILE_NAME } from "./payload.ts";
import { payloadFolders, readManifest, stagedVersion } from "./payloadFiles.ts";
import { isRehearsal, removeRehearsedLinks } from "./SkillLinks.ts";

const PYTHON_CACHE = "__pycache__";
/** `<module>.<interpreter>.pyc`, and with a number at the end while Python writes it. */
const CACHED_MODULE = /^([^.]+)\.[\w-]+(?:\.opt-[0-9a-z]+)?\.pyc(?:\.\d+)?$/u;
/** Magic, flags, and the time and size of the script, with four bytes each. */
const CACHE_HEADER_BYTES = 16;
/**
 * Removed at the end, so that an interrupted removal can start again from them: `<root>/setup` looks
 * for the bundle and then starts the setup file, and the manifest proves until the end that the
 * folder is ours.
 */
const KEPT_LONGEST = [CONFIG_FILE_NAME, BUNDLE_FILE_NAME, SETUP_FILE_NAME, MANIFEST_FILE_NAME];

interface VersionContent {
  readonly files: Array<string>;
  readonly compiled: Array<string>;
  /** From the outside to the inside. */
  readonly folders: Array<string>;
  readonly foreign: Array<string>;
}

/** Whether Python made the file in a cache folder from the script that is beside that folder. */
const isCompiled = Effect.fnUntraced(function* (
  folder: string,
  files: ReadonlySet<string>,
  relative: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cache = path.dirname(relative);
  const module = CACHED_MODULE.exec(path.basename(relative))?.[1];
  if (path.basename(cache) !== PYTHON_CACHE || module === undefined) return false;
  const script = path.join(path.dirname(cache), `${module}.py`);
  const source = files.has(script) ? yield* entryAt(path.join(folder, script)) : null;
  if (source === null || Option.isNone(source.mtime)) return false;
  const start = yield* Effect.scoped(
    fileSystem
      .open(path.join(folder, relative), { flag: "r", noFollow: true })
      .pipe(Effect.flatMap((file) => file.readAlloc(CACHE_HEADER_BYTES))),
  );
  if (Option.isNone(start) || start.value.length < CACHE_HEADER_BYTES) return false;
  const header = new DataView(start.value.buffer, start.value.byteOffset, CACHE_HEADER_BYTES);
  return (
    header.getUint32(4, true) === 0 &&
    header.getUint32(8, true) === Math.floor(source.mtime.value.getTime() / 1000) &&
    header.getUint32(12, true) === Number(source.size)
  );
});

/** Sorts what is in a version folder, without following a link. All paths are relative. */
const contentOf = Effect.fnUntraced(function* (
  folder: string,
  files: ReadonlySet<string>,
  folders: ReadonlySet<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const content: VersionContent = { files: [], compiled: [], folders: [], foreign: [] };
  const waiting = [""];
  for (let at = waiting.shift(); at !== undefined; at = waiting.shift()) {
    const isCache = path.basename(at) === PYTHON_CACHE;
    for (const { name, type } of yield* fileSystem.readDirectoryEntries(path.join(folder, at))) {
      const relative = at === "" ? name : `${at}/${name}`;
      const written = relative.endsWith(TEMPORARY_SUFFIX)
        ? relative.slice(0, -TEMPORARY_SUFFIX.length)
        : relative;
      const isOurFolder = folders.has(relative) || (name === PYTHON_CACHE && !isCache);
      if (type === "File" && (files.has(relative) || files.has(written))) {
        content.files.push(relative);
      } else if (type === "File" && (yield* isCompiled(folder, files, relative))) {
        content.compiled.push(relative);
      } else if (type === "Directory" && isOurFolder) {
        content.folders.push(relative);
        waiting.push(relative);
      } else {
        content.foreign.push(relative);
      }
    }
  }
  return content;
});

/** Removes a folder of ours if it is empty. Returns what somebody else put there. */
export const removeOwnFolder = Effect.fnUntraced(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* entryAt(folder)) === null) return [];
  const left = yield* fileSystem.readDirectory(folder);
  if (left.length === 0) yield* fileSystem.remove(folder);
  return left.map((name) => path.join(folder, name));
});

/**
 * Removes a finished or unfinished version if its manifest proves that it is the one with this ID.
 * Returns what somebody else put there, which stays.
 */
const removeVersion = Effect.fn("RemoveVersions.one")(function* (folder: string, id: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* readManifest(folder);
  if (found?.manifest.id !== id) {
    const unfinished = path.join(folder, `${MANIFEST_FILE_NAME}${TEMPORARY_SUFFIX}`);
    if ((yield* entryAt(unfinished))?.type === "File") yield* fileSystem.remove(unfinished);
    return (yield* removeOwnFolder(folder)).length > 0 ? [folder] : [];
  }
  const { files } = found.manifest;
  // The one file that the manifest can't list, because it is written later.
  const settings = yield* readOwnFile(path.join(folder, CONFIG_FILE_NAME), {
    maxBytes: 64 * 1024,
  }).pipe(Effect.orElseSucceed(() => null));
  const written = [MANIFEST_FILE_NAME];
  if (settings === null || isOwnSettings(settings)) written.push(CONFIG_FILE_NAME);
  const content = yield* contentOf(
    folder,
    new Set([...files.map((file) => file.path), ...written]),
    new Set(payloadFolders(files)),
  );
  const remove = (relative: string) => fileSystem.remove(path.join(folder, relative));
  // Before the scripts that prove them.
  for (const file of content.compiled) yield* remove(file);
  for (const file of content.files) if (!KEPT_LONGEST.includes(file)) yield* remove(file);
  for (const inner of content.folders.toReversed()) {
    if (!content.foreign.some((entry) => entry.startsWith(`${inner}/`))) yield* remove(inner);
  }
  for (const file of KEPT_LONGEST) if (content.files.includes(file)) yield* remove(file);
  if (content.foreign.length === 0) yield* fileSystem.remove(folder);
  return content.foreign.map((entry) => path.join(folder, entry));
});

/** Takes away what an ended run left. Returns the rest, and null if the folder is something else. */
const removeUnfinishedFolder = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  const name = path.basename(folder);
  if (isRehearsal(name)) {
    const links = yield* removeRehearsedLinks(folder);
    if (links !== null) yield* removeOwnFolder(links);
    return yield* removeOwnFolder(folder);
  }
  const version = stagedVersion(name);
  return version === null ? null : yield* removeVersion(folder, version);
});

export const removeUnfinished = Effect.fn("RemoveVersions.unfinished")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { versions } = installedPaths(yield* CompanionHost, path);
  if ((yield* entryAt(versions)) === null) return;
  for (const { name, type } of yield* fileSystem.readDirectoryEntries(versions)) {
    if (type === "Directory") yield* removeUnfinishedFolder(path.join(versions, name));
  }
});

/**
 * Removes all versions except the ones in use. The one that `<root>/setup` runs comes last, and it
 * stays as long as another one does, because that command has to finish the removal later.
 */
export const removeVersions = Effect.fn("RemoveVersions.all")(function* (input: {
  readonly used: ReadonlyArray<string>;
  readonly namedBySetup: string | null;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { versions } = installedPaths(yield* CompanionHost, path);
  const foreign: Array<string> = [];
  const last: Array<string> = [];
  for (const { name, type } of yield* onPath(versions, fileSystem.readDirectoryEntries(versions))) {
    const at = path.join(versions, name);
    if (type !== "Directory") {
      foreign.push(at);
    } else if (!isVersionId(name)) {
      foreign.push(...((yield* onPath(at, removeUnfinishedFolder(at))) ?? [at]));
    } else if (name === input.namedBySetup) {
      last.push(at);
    } else if (!input.used.includes(name)) {
      foreign.push(...(yield* onPath(at, removeVersion(at, name))));
    }
  }
  if (input.used.length > 0) return foreign;
  for (const at of last) {
    foreign.push(...(yield* onPath(at, removeVersion(at, path.basename(at)))));
  }
  return foreign;
});
