import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { runCommand } from "../command.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { entryAt } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { isOwnLink, rootSpellings } from "./ownPaths.ts";
import { YOYO_FOLDER, YOYO_PLUGINS } from "./payload.ts";
import { packageSkills } from "./payloadFiles.ts";
import { SetupError } from "./SetupError.ts";
import { type SkillFolder, skillEntries } from "./skillFolders.ts";

/** Name and text of each link of ours in one folder. */
export type OwnLinks = ReadonlyMap<string, string>;

const REHEARSAL_PREFIX = ".new-skills-";
const REHEARSAL_NAME = /^\.new-skills-[A-Za-z0-9]{6}$/u;
const REHEARSAL_FOLDER = "skills";
const TEMPORARY = /^\.(.+)\.yoyo-setup$/u;
const temporaryName = (name: string) => `.${name}.yoyo-setup`;
const skillsFailed = (cause: unknown) => new SetupError({ reason: "skills_failed", cause });

/** Every link of ours in a folder, also of a skill that this version no longer has. */
export const ownLinksIn = Effect.fnUntraced(function* (folder: SkillFolder) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const links = new Map<string, string>();
  if ((yield* entryAt(folder.real)) === null) return links;
  const roots = yield* rootSpellings;
  for (const { name, type } of yield* fileSystem.readDirectoryEntries(folder.real)) {
    if (type !== "SymbolicLink") continue;
    const text = yield* fileSystem.readLink(path.join(folder.real, name));
    if (isOwnLink(roots, name, text)) links.set(name, text);
  }
  return links;
});

/** Takes away the link that a kill left between the two steps of `replaceLink`. */
export const removeUnfinishedLinks = Effect.fnUntraced(function* (folder: SkillFolder) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* entryAt(folder.real)) === null) return;
  const roots = yield* rootSpellings;
  for (const { name, type } of yield* fileSystem.readDirectoryEntries(folder.real)) {
    const skill = TEMPORARY.exec(name)?.[1];
    if (skill === undefined || type !== "SymbolicLink") continue;
    const at = path.join(folder.real, name);
    if (isOwnLink(roots, skill, yield* fileSystem.readLink(at))) yield* fileSystem.remove(at);
  }
});

/** The skill is there at every moment, with the old or with the new target. */
const replaceLink = Effect.fnUntraced(function* (folder: SkillFolder, name: string, text: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = path.join(folder.real, temporaryName(name));
  yield* fileSystem.symlink(text, temporary);
  yield* fileSystem
    .rename(temporary, path.join(folder.real, name))
    .pipe(Effect.onError(() => fileSystem.remove(temporary).pipe(Effect.ignore)));
});

/** Changes only links of ours, so an entry that somebody else put there meanwhile stays. */
export const restoreLinks = Effect.fnUntraced(function* (folder: SkillFolder, before: OwnLinks) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* removeUnfinishedLinks(folder);
  const now = yield* ownLinksIn(folder);
  for (const name of now.keys()) {
    if (!before.has(name)) yield* fileSystem.remove(path.join(folder.real, name));
  }
  for (const [name, text] of before) {
    if (now.get(name) === text) continue;
    const isFree = (yield* entryAt(path.join(folder.real, name))) === null;
    if (now.has(name) || isFree) yield* replaceLink(folder, name, text);
  }
});

export const removeOwnLinks = (folder: SkillFolder) => restoreLinks(folder, new Map());

export const isRehearsal = (name: string) => REHEARSAL_NAME.test(name);

/** Takes away the links of a rehearsal that ended too early. Returns the folder that held them. */
export const removeRehearsedLinks = Effect.fnUntraced(function* (rehearsal: string) {
  const path = yield* Path.Path;
  const folder = path.join(rehearsal, REHEARSAL_FOLDER);
  if ((yield* entryAt(folder))?.type !== "Directory") return null;
  yield* removeOwnLinks({ path: folder, real: folder, exists: true, isTarget: false });
  return folder;
});

/** Runs Yoyo's own installers of one version for one skill folder, and then their checks. */
const runInstallers = Effect.fnUntraced(function* (versionFolder: string, target: string) {
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  for (const plugin of YOYO_PLUGINS) {
    const script = path.join(
      versionFolder,
      YOYO_FOLDER,
      "plugins",
      plugin,
      "scripts/install-skills.sh",
    );
    for (const mode of [[], ["--check"]]) {
      const { exitCode } = yield* runCommand({
        program: "install-skills",
        command: "/bin/bash",
        args: [script, "--target", target, ...mode],
        env: {
          HOME: host.home,
          PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
          PYTHONDONTWRITEBYTECODE: "1",
        },
        timeout: "60 seconds",
      }).pipe(Effect.mapError(skillsFailed));
      if (exitCode !== 0) return yield* new SetupError({ reason: "skills_failed" });
    }
  }
});

/** Shows before the first visible change that the installers of this version work on this Mac. */
export const rehearseInstallers = Effect.fn("SkillLinks.rehearse")(function* (
  versionFolder: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { versions } = installedPaths(yield* CompanionHost, path);
  yield* Effect.acquireUseRelease(
    fileSystem
      .makeTempDirectory({ directory: versions, prefix: REHEARSAL_PREFIX })
      .pipe(Effect.mapError(skillsFailed)),
    (folder) => runInstallers(versionFolder, path.join(folder, REHEARSAL_FOLDER)),
    (folder) => fileSystem.remove(folder, { recursive: true }).pipe(Effect.ignore),
  );
});

/** Points every skill of the version in this folder to it. An entry that is not ours stays. */
export const installLinks = Effect.fn("SkillLinks.install")(function* (
  versionFolder: string,
  folder: SkillFolder,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const realVersion = yield* fileSystem.realPath(versionFolder).pipe(Effect.mapError(skillsFailed));
  const skills = yield* packageSkills(versionFolder).pipe(Effect.mapError(skillsFailed));
  const targets = new Map(
    skills.map(({ plugin, name }) => [
      name,
      path.join(realVersion, YOYO_FOLDER, "plugins", plugin, "skills", name),
    ]),
  );
  const links = yield* ownLinksIn(folder).pipe(Effect.mapError(skillsFailed));
  for (const [name, text] of links) {
    const target = targets.get(name);
    if (target === undefined || text === target) continue;
    yield* replaceLink(folder, name, target).pipe(Effect.mapError(skillsFailed));
  }
  const entries = yield* skillEntries(folder, skills, yield* rootSpellings).pipe(
    Effect.mapError(skillsFailed),
  );
  // The installers refuse a link of the user into another version, and they don't name it.
  const old = entries.find(
    ({ kind, real }) => kind === "alias" && real?.startsWith(`${realVersion}/`) !== true,
  );
  if (old !== undefined) {
    const subject = path.join(folder.path, old.name);
    return yield* new SetupError({ reason: "foreign_file", subject });
  }
  yield* runInstallers(versionFolder, folder.real);
  for (const name of links.keys()) {
    if (targets.has(name)) continue;
    yield* fileSystem.remove(path.join(folder.real, name)).pipe(Effect.mapError(skillsFailed));
  }
});
