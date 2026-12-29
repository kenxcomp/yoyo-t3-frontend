import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { CompanionHost } from "../CompanionHost.ts";
import { entryAt } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { isOwnLink } from "./ownPaths.ts";
import type { PackageSkill } from "./payloadFiles.ts";
import { SetupError } from "./SetupError.ts";

export interface SkillFolder {
  /** As the user knows it. */
  readonly path: string;
  /** Without links, also if the folder itself is still missing. */
  readonly real: string;
  readonly exists: boolean;
  /** Whether new skills go here: always for `~/.agents`, and for `~/.claude` if that exists. */
  readonly isTarget: boolean;
}

/** The real path of a folder. Null if nothing is there. Fails for a link that leads nowhere. */
const resolveFolder = Effect.fnUntraced(function* (folder: string, subject: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const unusable = (cause?: unknown) =>
    new SetupError({
      reason: "skill_folder_unusable",
      subject,
      ...(cause === undefined ? {} : { cause }),
    });
  if ((yield* entryAt(folder).pipe(Effect.mapError(unusable))) === null) return null;
  const real = yield* fileSystem.realPath(folder).pipe(Effect.mapError(unusable));
  const info = yield* fileSystem.stat(real).pipe(Effect.mapError(unusable));
  return info.type === "Directory" ? real : yield* unusable();
});

/** The skill folders in the order in which they are searched. Two that are one count once. */
export const skillFolders = Effect.fn("SkillFolders.resolve")(function* (
  onUnusable: "fail" | "skip" = "fail",
) {
  const path = yield* Path.Path;
  const paths = installedPaths(yield* CompanionHost, path);
  const [agents] = paths.skillFolders;
  const found: Array<SkillFolder> = [];
  for (const folder of paths.skillFolders) {
    const parent = path.dirname(folder);
    const resolving = Effect.gen(function* () {
      const realParent = yield* resolveFolder(parent, folder);
      return { realParent, real: realParent && (yield* resolveFolder(folder, folder)) };
    });
    const result = yield* onUnusable === "fail"
      ? resolving
      : resolving.pipe(Effect.orElseSucceed(() => null));
    if (result === null) continue;
    const { realParent, real } = result;
    const resolved = real ?? path.join(realParent ?? parent, path.basename(folder));
    if (found.some((other) => other.real === resolved)) continue;
    found.push({
      path: folder,
      real: resolved,
      exists: real !== null,
      isTarget: folder === agents || realParent !== null,
    });
  }
  return found;
});

export interface SkillEntry extends PackageSkill {
  /**
   * `alias` is a link that the user made to a skill of ours. It follows our own links, so it is no
   * other Yoyo, but it is not ours either.
   */
  readonly kind: "own" | "alias" | "foreign";
  /** Null for an entry that leads nowhere. */
  readonly real: string | null;
}

/** What is at the places of the skills in one folder. */
export const skillEntries = Effect.fnUntraced(function* (
  folder: SkillFolder,
  skills: ReadonlyArray<PackageSkill>,
  roots: ReadonlyArray<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries: Array<SkillEntry> = [];
  if (!folder.exists) return entries;
  for (const skill of skills) {
    const at = path.join(folder.real, skill.name);
    const info = yield* entryAt(at);
    if (info === null) continue;
    const real = Option.getOrNull(yield* fileSystem.realPath(at).pipe(Effect.option));
    const isOwn =
      info.type === "SymbolicLink" && isOwnLink(roots, skill.name, yield* fileSystem.readLink(at));
    const isAlias = roots.some((root) => real?.startsWith(`${root}/versions/`) === true);
    entries.push({ ...skill, kind: isOwn ? "own" : isAlias ? "alias" : "foreign", real });
  }
  return entries;
});
