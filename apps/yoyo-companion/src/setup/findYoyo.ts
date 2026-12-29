import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { CompanionHost } from "../CompanionHost.ts";
import { isFileAt } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { onPath } from "./onPath.ts";
import { rootSpellings } from "./ownPaths.ts";
import { YOYO_PLUGINS, type YoyoPlugin } from "./payload.ts";
import { packageSkills } from "./payloadFiles.ts";
import type { SetupError } from "./SetupError.ts";
import { type SkillEntry, skillEntries, skillFolders } from "./skillFolders.ts";

/** Plan section 5. `root` is the folder of the t3-workflow plugin whose bridge is used. */
export type FoundYoyo =
  | {
      /** Installed by the user. Nothing of it is ever changed. */
      readonly kind: "foreign";
      readonly root: string;
      readonly missing: ReadonlyArray<YoyoPlugin>;
    }
  | {
      readonly kind: "own";
      readonly root: string;
      /** A skill folder that also has an entry of another Yoyo, but none of t3-workflow. */
      readonly mixedWith: string | null;
    }
  | { readonly kind: "none" }
  | {
      readonly kind: "refused";
      readonly reason: "yoyo_too_old" | "yoyo_other_contract" | "yoyo_incomplete";
      /** The folder that the sentence names. */
      readonly folder: string;
    };

const WORKFLOW: YoyoPlugin = "t3-workflow";
const COORDINATOR = "t3-branch-coordinator";
const CONTRACT = 1;
const CONTRACT_LINE = /^CONTRACT\s*=\s*(\d+)\s*(?:#.*)?$/mu;
/** Below the t3-workflow plugin folder. */
export const BRIDGE_SCRIPT = "scripts/t3-native-bridge.py";

/** The skill that stands for the t3-workflow of a folder. A link that leads nowhere says nothing. */
const leadOf = (entries: ReadonlyArray<SkillEntry>) => {
  const resolved = entries.filter(({ real }) => real !== null);
  return (
    resolved.find(({ name }) => name === COORDINATOR) ??
    resolved.find(({ plugin }) => plugin === WORKFLOW)
  );
};

/** Reads the contract as text. No program of an installation that may not fit runs for this. */
const inspectPlugin = Effect.fnUntraced(function* (root: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contract = yield* fileSystem
    .readFileString(path.join(root, "nativebridge/__init__.py"))
    .pipe(
      Effect.map((text) => CONTRACT_LINE.exec(text)?.[1]),
      Effect.orElseSucceed(() => undefined),
    );
  if (contract !== undefined && (yield* isFileAt(path.join(root, BRIDGE_SCRIPT)))) {
    return Number(contract) === CONTRACT ? "usable" : "yoyo_other_contract";
  }
  const isWorkflow =
    path.basename(root) === WORKFLOW ||
    (yield* isFileAt(path.join(root, "scripts/install-skills.sh")));
  // A skill that was copied out of its plugin says nothing about a version.
  return isWorkflow ? "yoyo_too_old" : "unknown";
});

const search = Effect.fn("FindYoyo.search")(function* () {
  const path = yield* Path.Path;
  const host = yield* CompanionHost;
  const { bundlePath } = host;
  const paths = installedPaths(host, path);
  const roots = yield* rootSpellings;
  const skills = yield* onPath(bundlePath, packageSkills(path.dirname(bundlePath)));
  const found = [];
  for (const folder of yield* skillFolders()) {
    const entries = yield* onPath(folder.path, skillEntries(folder, skills, roots));
    found.push({ folder, entries: entries.filter(({ kind }) => kind !== "alias") });
  }
  const foreign = found.flatMap(({ entries }) => entries.filter(({ kind }) => kind === "foreign"));

  let own: string | null = null;
  let refused: Extract<FoundYoyo, { readonly kind: "refused" }> | null = null;
  for (const { entries } of found) {
    const lead = leadOf(entries);
    if (lead === undefined || lead.real === null) continue;
    const root = path.dirname(path.dirname(lead.real));
    if (lead.kind === "own") {
      // The installers write real paths. The report names our folder as the user knows it.
      own ??= path.join(paths.root, path.relative(roots.at(-1) ?? paths.root, root));
      continue;
    }
    const state = yield* inspectPlugin(root);
    if (state === "usable") {
      const missing = YOYO_PLUGINS.filter(
        (plugin) =>
          plugin !== WORKFLOW &&
          !foreign.some((entry) => entry.plugin === plugin && entry.real !== null),
      );
      return { kind: "foreign", root, missing } satisfies FoundYoyo;
    } else if (state !== "unknown") {
      refused ??= { kind: "refused", reason: state, folder: root };
    }
  }
  if (refused !== null) return refused;
  const mixedWith =
    found.find(({ entries }) => entries.some(({ kind }) => kind === "foreign"))?.folder.path ??
    null;
  if (own !== null) return { kind: "own", root: own, mixedWith } satisfies FoundYoyo;
  if (mixedWith === null) return { kind: "none" } satisfies FoundYoyo;
  return {
    kind: "refused",
    reason: "yoyo_incomplete",
    folder: mixedWith,
  } satisfies FoundYoyo;
});

/** Which Yoyo is used now. Setup, status and each start of the bridge ask the same question. */
export const findYoyo: Effect.Effect<
  FoundYoyo,
  SetupError,
  CompanionHost | FileSystem.FileSystem | Path.Path
> = search();
