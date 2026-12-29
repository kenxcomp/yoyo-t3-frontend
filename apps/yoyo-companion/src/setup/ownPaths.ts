import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { CompanionHost } from "../CompanionHost.ts";
import { installedPaths } from "../installedPaths.ts";
import { BUNDLE_FILE_NAME, YOYO_FOLDER, YOYO_PLUGINS } from "./payload.ts";

export const isVersionId = (name: string) => /^[0-9a-f]{16}$/u.test(name);

/**
 * The root as this program writes it and as Yoyo's installers and the bridge do, which resolve all
 * links first. Both are the same without a link above the root.
 */
export const rootSpellings = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const { root } = installedPaths(host, path);
  const real = yield* fileSystem.realPath(root).pipe(
    // Links into a root that is gone are still ours.
    Effect.catch(() =>
      Effect.map(fileSystem.realPath(host.home), (home) =>
        path.join(home, path.relative(host.home, root)),
      ),
    ),
    Effect.orElseSucceed(() => root),
  );
  return [...new Set([root, real])];
});

/** The parts below `versions/`, the ID first. Null for a path outside of a version folder. */
const partsInVersion = (roots: ReadonlyArray<string>, text: string) => {
  const root = roots.find((candidate) => text.startsWith(`${candidate}/versions/`));
  if (root === undefined) return null;
  const parts = text.slice(`${root}/versions/`.length).split("/");
  return isVersionId(parts[0] ?? "") ? parts : null;
};

export const versionOfBundle = (roots: ReadonlyArray<string>, bundle: string) => {
  const parts = partsInVersion(roots, bundle);
  return parts?.length === 2 && parts[1] === BUNDLE_FILE_NAME ? (parts[0] ?? null) : null;
};

/** Only the unresolved text of a link proves that this program made it. */
export const isOwnLink = (roots: ReadonlyArray<string>, name: string, text: string) => {
  const [, yoyo, plugins, plugin, skills, skill, ...rest] = partsInVersion(roots, text) ?? [];
  return (
    yoyo === YOYO_FOLDER &&
    plugins === "plugins" &&
    YOYO_PLUGINS.some((known) => known === plugin) &&
    skills === "skills" &&
    skill === name &&
    rest.length === 0
  );
};
