import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { CONFIG_FILE_NAME } from "../CompanionConfig.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { entryAt, TEMPORARY_SUFFIX } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { onPath } from "./onPath.ts";
import { isVersionId } from "./ownPaths.ts";
import {
  BUNDLE_FILE_NAME,
  MANIFEST_FILE_NAME,
  type PayloadFile,
  SETUP_FILE_NAME,
} from "./payload.ts";
import { payloadFolders, readManifest, stagedVersion } from "./payloadFiles.ts";
import { isRehearsal, removeRehearsedLinks } from "./SkillLinks.ts";

const PYTHON_CACHE = "__pycache__";
/** `<module>.<interpreter>.pyc`, and with a number at the end while Python writes it. */
const CACHED_MODULE = /^([^.]+)\.[\w-]+(?:\.opt-[0-9a-z]+)?\.pyc(?:\.\d+)?$/u;
/**
 * Removed at the end, so that an interrupted removal can start again from them: the manifest proves
 * that a folder is ours, and `<root>/setup` proves it for the one whose program it runs. That command
 * looks for the bundle and then starts the setup file, so the setup file goes last.
 */
const KEPT_LONGEST = [CONFIG_FILE_NAME, SETUP_FILE_NAME, BUNDLE_FILE_NAME, MANIFEST_FILE_NAME];
const KEPT_LONGEST_BY_SETUP = [
  CONFIG_FILE_NAME,
  MANIFEST_FILE_NAME,
  BUNDLE_FILE_NAME,
  SETUP_FILE_NAME,
];
/** What an interrupted removal can leave after the manifest. */
const KEPT_AFTER_MANIFEST = [BUNDLE_FILE_NAME, SETUP_FILE_NAME];

interface VersionContent {
  readonly files: Array<string>;
  /** From the outside to the inside. */
  readonly folders: Array<string>;
  readonly foreign: Array<string>;
}

/** Whether Python made the file in a cache folder from a script of ours. */
const isCacheOf = (files: ReadonlySet<string>, cache: string, name: string) => {
  const module = CACHED_MODULE.exec(name)?.[1];
  return module !== undefined && files.has(`${cache.slice(0, -PYTHON_CACHE.length)}${module}.py`);
};

/** Sorts what is in a version folder, without following a link. All paths are relative. */
const contentOf = Effect.fnUntraced(function* (
  folder: string,
  files: ReadonlySet<string>,
  folders: ReadonlySet<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const content: VersionContent = { files: [], folders: [], foreign: [] };
  const waiting = [""];
  for (let at = waiting.shift(); at !== undefined; at = waiting.shift()) {
    const isCache = path.basename(at) === PYTHON_CACHE;
    for (const { name, type } of yield* fileSystem.readDirectoryEntries(path.join(folder, at))) {
      const relative = at === "" ? name : `${at}/${name}`;
      const written = relative.endsWith(TEMPORARY_SUFFIX)
        ? relative.slice(0, -TEMPORARY_SUFFIX.length)
        : relative;
      const isOurFile =
        files.has(relative) || files.has(written) || (isCache && isCacheOf(files, at, name));
      const isOurFolder = folders.has(relative) || (name === PYTHON_CACHE && !isCache);
      if (type === "File" && isOurFile) {
        content.files.push(relative);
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

/** Removes the known files of a folder of ours. Returns what somebody else put there, which stays. */
const removeKnown = Effect.fnUntraced(function* (
  folder: string,
  listed: ReadonlyArray<PayloadFile>,
  keptLongest: ReadonlyArray<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const content = yield* contentOf(
    folder,
    new Set([...listed.map((file) => file.path), ...keptLongest]),
    new Set(payloadFolders(listed)),
  );
  const remove = (relative: string) => fileSystem.remove(path.join(folder, relative));
  for (const file of content.files) if (!keptLongest.includes(file)) yield* remove(file);
  for (const inner of content.folders.toReversed()) {
    if (!content.foreign.some((entry) => entry.startsWith(`${inner}/`))) yield* remove(inner);
  }
  for (const file of keptLongest) if (content.files.includes(file)) yield* remove(file);
  if (content.foreign.length === 0) yield* fileSystem.remove(folder);
  return content.foreign.map((entry) => path.join(folder, entry));
});

const removeVersion = Effect.fn("RemoveVersions.one")(function* (
  folder: string,
  isNamedBySetup: boolean,
) {
  const path = yield* Path.Path;
  const found = yield* readManifest(folder);
  if (found?.manifest.id === path.basename(folder)) {
    const keptLongest = isNamedBySetup ? KEPT_LONGEST_BY_SETUP : KEPT_LONGEST;
    return yield* removeKnown(folder, found.manifest.files, keptLongest);
  }
  if (isNamedBySetup) return yield* removeKnown(folder, [], KEPT_AFTER_MANIFEST);
  return (yield* removeOwnFolder(folder)).length > 0 ? [folder] : [];
});

/**
 * Takes away what an ended run left among the versions. The name alone proves nothing, so only what
 * the manifest in it lists, or links of ours, go. Returns the rest, and null for another folder.
 */
const removeUnfinishedFolder = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  const name = path.basename(folder);
  if (isRehearsal(name)) {
    const links = yield* removeRehearsedLinks(folder);
    if (links !== null) yield* removeOwnFolder(links);
    return yield* removeOwnFolder(folder);
  }
  const version = stagedVersion(name);
  if (version === null) return null;
  const found = yield* readManifest(folder);
  const listed = found?.manifest.id === version ? found.manifest.files : [];
  // The manifest itself can be cut in the middle.
  return yield* removeKnown(folder, listed, [MANIFEST_FILE_NAME]);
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
      foreign.push(...(yield* onPath(at, removeVersion(at, false))));
    }
  }
  if (input.used.length > 0) return foreign;
  for (const at of last) foreign.push(...(yield* onPath(at, removeVersion(at, true))));
  return foreign;
});
