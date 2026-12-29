import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { runCommand } from "../command.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { isFileAt } from "../files.ts";
import { SetupError } from "./SetupError.ts";

/** The Node that this program is built for: `^22.16 || ^23.11 || >=24.10`. */
const isSuitableNode = (version: string) => {
  const [major = 0, minor = 0] = version.split(".").map((part) => Number.parseInt(part, 10));
  if (major === 22) return minor >= 16;
  if (major === 23) return minor >= 11;
  return major > 24 || (major === 24 && minor >= 10);
};

const isSuitablePython = (answer: string) => {
  const [, major, minor] = /^Python (\d+)\.(\d+)/u.exec(answer) ?? [];
  return Number(major) === 3 && Number(minor) >= 9;
};

/** Every command needs these two. The files of root would not belong to the user. */
export const requireUserOnMac = Effect.gen(function* () {
  const host = yield* CompanionHost;
  if (host.platform !== "darwin") return yield* new SetupError({ reason: "not_macos" });
  if (host.uid === 0) return yield* new SetupError({ reason: "run_as_root" });
});

/** The answer to `--version`. Null if the program is missing or does not run. */
const versionAnswer = Effect.fnUntraced(function* (command: string) {
  if (!(yield* isFileAt(command))) return null;
  return yield* runCommand({
    program: "version check",
    command,
    args: ["--version"],
    timeout: "30 seconds",
  }).pipe(
    Effect.map(({ exitCode, stdout }) => (exitCode === 0 ? stdout.trim() : null)),
    Effect.orElseSucceed(() => null),
  );
});

/**
 * Homebrew removes the folder of a version with the next upgrade. Its `opt` link stays, also for a
 * formula such as `node@24` that is not linked into `bin`.
 */
const homebrewAlias = (node: string) => node.replace(/\/Cellar\/([^/]+)\/[^/]+\//u, "/opt/$1/");

/** Finds the programs and runs them, because the ones of macOS can be there and not work. */
export const requirePrograms = Effect.fn("Requirements.programs")(function* (
  givenPython: string | undefined,
) {
  const host = yield* CompanionHost;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!isSuitableNode(host.nodeVersion)) {
    return yield* new SetupError({ reason: "node_unsuitable", subject: host.nodeVersion });
  }

  // Without the developer tools, these programs of macOS open a dialog when they run.
  const hasDeveloperTools = yield* Effect.cached(
    runCommand({
      program: "xcode-select",
      command: host.xcodeSelect,
      args: ["-p"],
      timeout: "30 seconds",
    }).pipe(
      Effect.map(({ exitCode }) => exitCode === 0),
      Effect.orElseSucceed(() => false),
    ),
  );
  const ask = Effect.fnUntraced(function* (command: string) {
    const isOfSystem = path.dirname(command) === host.systemTools;
    if (isOfSystem && !(yield* hasDeveloperTools)) return null;
    return yield* versionAnswer(command);
  });
  const firstOf = Effect.fnUntraced(function* (
    commands: ReadonlyArray<string>,
    fits: (answer: string) => boolean,
  ) {
    for (const command of new Set(commands)) {
      const answer = yield* ask(command);
      if (answer !== null && fits(answer)) return command;
    }
    return null;
  });
  const inToolFolders = (name: string) => host.toolFolders.map((folder) => path.join(folder, name));

  if ((yield* firstOf(inToolFolders("git"), () => true)) === null) {
    return yield* new SetupError({ reason: "git_missing" });
  }
  const given = givenPython === undefined ? null : path.resolve(givenPython);
  const python = yield* firstOf(
    given === null
      ? [path.join(host.systemTools, "python3"), ...inToolFolders("python3")]
      : [given],
    isSuitablePython,
  );
  if (python === null) {
    return yield* given === null
      ? new SetupError({ reason: "python_missing" })
      : new SetupError({ reason: "python_unsuitable", subject: given });
  }

  const realNode = yield* fileSystem
    .realPath(host.nodePath)
    .pipe(Effect.orElseSucceed(() => host.nodePath));
  let node = host.nodePath;
  for (const alias of [homebrewAlias(realNode), ...host.nodeAliases.toReversed()]) {
    const real = yield* fileSystem.realPath(alias).pipe(Effect.orElseSucceed(() => null));
    if (real === realNode) node = alias;
  }
  return { python, node };
});
