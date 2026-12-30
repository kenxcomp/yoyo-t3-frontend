#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";

import { loadRepoEnv } from "./lib/public-config.ts";
import { buildPackage } from "./lib/yoyo-package/buildPackage.ts";
import { NOTICE_FILE } from "./lib/yoyo-package/layout.ts";
import { PackageError } from "./lib/yoyo-package/PackageError.ts";
import { runProgram } from "./lib/yoyo-package/runProgram.ts";
import { makeLock } from "./lib/yoyo-package/snapshot.ts";
import { YoyoLock } from "./lib/yoyo-package/yoyoLock.ts";

const LockFile = fromJsonStringPretty(YoyoLock);
const decodeLock = Schema.decodeUnknownEffect(LockFile);
const encodeLock = Schema.encodeEffect(LockFile);

/** Goes into the name of the archive. */
const AppVersion = Schema.String.check(
  Schema.isPattern(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u),
);

const readLock = Effect.fn("readLock")(function* (lockPath: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(lockPath).pipe(
    Effect.flatMap(decodeLock),
    Effect.mapError((cause) => new PackageError({ reason: "lock_unreadable", cause })),
  );
});

const updateLock = Effect.fn("updateLock")(function* (input: {
  readonly lockPath: string;
  readonly commit: string;
  readonly repository: string | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const lock = yield* readLock(input.lockPath);
  const next = yield* makeLock({
    lock,
    commit: input.commit,
    repository: input.repository ?? lock.repository,
  });
  yield* encodeLock(next).pipe(
    Effect.flatMap((text) => fs.writeFileString(input.lockPath, `${text}\n`)),
    Effect.mapError((cause) => new PackageError({ reason: "file_error", cause })),
  );
  yield* Console.log(`Yoyo is pinned to ${next.commit}\nDigest: ${next.digest}`);
});

const requireCleanCheckout = Effect.fn("requireCleanCheckout")(function* (root: string) {
  const changes = yield* runProgram({
    program: "git",
    args: ["status", "--porcelain", "--untracked-files=all"],
    cwd: root,
    reason: "command_failed",
  });
  if (changes !== "") return yield* new PackageError({ reason: "checkout_dirty" });
});

const release = Effect.fn("release")(function* (input: {
  readonly root: string;
  readonly lockPath: string;
  readonly appVersion: string;
  readonly outDir: string;
  readonly repository: string | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { root } = input;
  // The web build reads the same files, so an address in `.env` counts as well.
  const repoEnv = loadRepoEnv({ repoRoot: root });
  for (const name of ["VITE_HTTP_URL", "VITE_WS_URL"]) {
    if (repoEnv[name]?.trim()) {
      return yield* new PackageError({ reason: "origin_set", subject: name });
    }
  }
  yield* requireCleanCheckout(root);
  const lock = yield* readLock(input.lockPath);
  const frontendCommit = (yield* runProgram({
    program: "git",
    args: ["rev-parse", "HEAD"],
    cwd: root,
    reason: "command_failed",
  })).trim();

  const web = path.join(root, "apps/web");
  const companion = path.join(root, "apps/yoyo-companion");
  yield* Console.log("Building the web app and the companion…");
  yield* runProgram({
    program: "vp",
    args: ["build"],
    cwd: web,
    env: {
      APP_VERSION: input.appVersion,
      T3CODE_WEB_SOURCEMAP: "0",
      T3CODE_BUILT_DEV: undefined,
      NODE_ENV: undefined,
    },
    reason: "command_failed",
    subject: "vp build",
  });
  yield* runProgram({
    program: "vp",
    args: ["pack"],
    cwd: companion,
    env: { NODE_ENV: undefined },
    reason: "command_failed",
    subject: "vp pack",
  });
  // A build can write generated sources. Then the commit would not name what is packed.
  yield* requireCleanCheckout(root);

  const environment = yield* HostProcess.Environment;
  const privateFolders = [root, ...(environment.HOME ? [environment.HOME] : [])];
  const realFolders = yield* Effect.forEach(privateFolders, (folder) => fs.realPath(folder)).pipe(
    Effect.mapError((cause) => new PackageError({ reason: "file_error", cause })),
  );
  const notice = path.join(root, NOTICE_FILE);
  const hasNotice = yield* fs
    .exists(notice)
    .pipe(Effect.mapError((cause) => new PackageError({ reason: "file_error", cause })));
  yield* Console.log(hasNotice ? "Packing…" : `Packing without ${NOTICE_FILE}, which is missing…`);
  const built = yield* buildPackage({
    webDist: path.join(web, "dist"),
    companionBundle: path.join(companion, "dist/companion.mjs"),
    setupScript: path.join(companion, "setup.sh"),
    license: path.join(root, "LICENSE"),
    notice: hasNotice ? notice : undefined,
    lock,
    yoyoRepository: input.repository,
    outDir: input.outDir,
    appVersion: input.appVersion,
    frontendCommit,
    privatePaths: [...new Set([...privateFolders, ...realFolders])],
  });
  yield* Console.log(
    [
      built.archive,
      `Size: ${built.bytes} bytes`,
      `SHA-256: ${built.sha256}`,
      `Payload: ${built.id}`,
    ].join("\n"),
  );
});

const command = Command.make(
  "build-yoyo-package",
  {
    appVersion: Flag.String("app-version").pipe(
      Flag.withDescription("Version of T3 Code that the frontend is for. Required for a build."),
      Flag.withSchema(AppVersion),
      Flag.optional,
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription("Folder for the archive (default: release/ of the checkout)."),
      Flag.optional,
    ),
    yoyoRepository: Flag.String("yoyo-repository").pipe(
      Flag.withDescription("A local clone of Yoyo. Commit and content are still checked."),
      Flag.optional,
    ),
    updateLock: Flag.String("update-lock").pipe(
      Flag.withDescription("Pin another commit of Yoyo (40 hex digits) and build nothing."),
      Flag.withSchema(YoyoLock.fields.commit),
      Flag.optional,
    ),
  },
  Effect.fn("buildYoyoPackage")(function* (flags) {
    const path = yield* Path.Path;
    const root = path.resolve(yield* path.fromFileUrl(new URL("..", import.meta.url)));
    const lockPath = path.join(root, "apps/yoyo-companion/yoyo.lock.json");
    const repository = Option.getOrUndefined(flags.yoyoRepository);
    if (Option.isSome(flags.updateLock)) {
      return yield* updateLock({ lockPath, commit: flags.updateLock.value, repository });
    }
    if (Option.isNone(flags.appVersion)) {
      return yield* new CliError.MissingOption({ option: "app-version" });
    }
    return yield* release({
      root,
      lockPath,
      appVersion: flags.appVersion.value,
      outDir: Option.match(flags.out, {
        onNone: () => path.join(root, "release"),
        onSome: (out) => path.resolve(out),
      }),
      repository,
    });
  }),
).pipe(Command.withDescription("Build the release archive of the Yoyo frontend."));

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
