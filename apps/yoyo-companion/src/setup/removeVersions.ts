import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { CONFIG_FILE_NAME } from "../CompanionConfig.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { TEMPORARY_SUFFIX } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { onPath } from "./onPath.ts";
import { isVersionId } from "./ownPaths.ts";
import { BUNDLE_FILE_NAME, MANIFEST_FILE_NAME, SETUP_FILE_NAME } from "./payload.ts";
import { payloadFolders, readManifest, UNFINISHED_PREFIX } from "./payloadFiles.ts";

const PYTHON_CACHE = "__pycache__";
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

interface VersionContent {
  readonly files: Array<string>;
  readonly caches: Array<string>;
  /** From the outside to the inside. */
  readonly folders: Array<string>;
  readonly foreign: Array<string>;
}

/** Sorts what is in a version folder, without following a link. All paths are relative. */
const contentOf = Effect.fnUntraced(function* (
  folder: string,
  files: ReadonlySet<string>,
  folders: ReadonlySet<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const content: VersionContent = { files: [], caches: [], folders: [], foreign: [] };
  const waiting = [""];
  for (let at = waiting.shift(); at !== undefined; at = waiting.shift()) {
    for (const { name, type } of yield* fileSystem.readDirectoryEntries(path.join(folder, at))) {
      const relative = at === "" ? name : `${at}/${name}`;
      const written = relative.endsWith(TEMPORARY_SUFFIX)
        ? relative.slice(0, -TEMPORARY_SUFFIX.length)
        : relative;
      if (type === "File" && (files.has(relative) || files.has(written))) {
        content.files.push(relative);
      } else if (type === "Directory" && name === PYTHON_CACHE) {
        content.caches.push(relative);
      } else if (type === "Directory" && folders.has(relative)) {
        content.folders.push(relative);
        waiting.push(relative);
      } else {
        content.foreign.push(relative);
      }
    }
  }
  return content;
});

/** Removes the files of one version. Returns what somebody else put there, which stays. */
const removeVersion = Effect.fn("RemoveVersions.one")(function* (
  folder: string,
  isNamedBySetup: boolean,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* readManifest(folder);
  const isOurs = found?.manifest.id === path.basename(folder);
  if (!isOurs && !isNamedBySetup) {
    if ((yield* fileSystem.readDirectory(folder)).length > 0) return [folder];
    yield* fileSystem.remove(folder);
    return [];
  }
  const keptLongest = isNamedBySetup ? KEPT_LONGEST_BY_SETUP : KEPT_LONGEST;
  // Without its manifest, only the last files of an interrupted removal are known.
  const listed = isOurs ? found.manifest.files : [];
  const content = yield* contentOf(
    folder,
    new Set([...listed.map((file) => file.path), ...keptLongest]),
    new Set(payloadFolders(listed)),
  );

  const remove = (relative: string) => fileSystem.remove(path.join(folder, relative));
  for (const file of content.files) if (!keptLongest.includes(file)) yield* remove(file);
  for (const cache of content.caches) {
    yield* fileSystem.remove(path.join(folder, cache), { recursive: true });
  }
  for (const inner of content.folders.toReversed()) {
    if (!content.foreign.some((entry) => entry.startsWith(`${inner}/`))) yield* remove(inner);
  }
  for (const file of keptLongest) if (content.files.includes(file)) yield* remove(file);
  if (content.foreign.length === 0) yield* fileSystem.remove(folder);
  return content.foreign.map((entry) => path.join(folder, entry));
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
    if (type === "Directory" && name.startsWith(UNFINISHED_PREFIX)) {
      yield* onPath(at, fileSystem.remove(at, { recursive: true }));
    } else if (type !== "Directory" || !isVersionId(name)) {
      foreign.push(at);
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
