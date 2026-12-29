import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { runCommand } from "../command.ts";
import { CONFIG_FILE_NAME, readSettingsAt } from "../CompanionConfig.ts";
import { CompanionHost } from "../CompanionHost.ts";
import { callControlSocket } from "../controlSocket.ts";
import { isSameInstance, readBridgeRecord, readBridgeStatus } from "../discovery.ts";
import { entryAt } from "../files.ts";
import { installedPaths } from "../installedPaths.ts";
import { BRIDGE_SCRIPT } from "./findYoyo.ts";
import { onPath } from "./onPath.ts";
import { isVersionId, rootSpellings } from "./ownPaths.ts";

/** `ps` is only asked. Nothing is ever ended through a process ID. */
const PS = "/bin/ps";
/** The command lines of all processes of a busy Mac. */
const PROCESS_LIST_LIMIT_BYTES = 32 * 1024 * 1024;
const encodeStop = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      op: Schema.Literal("stop"),
      version: Schema.Literal(1),
      instanceId: Schema.String,
    }),
  ),
);
const Stopped = Schema.Struct({ ok: Schema.Literal(true) });

/** Every T3 home for which an installed companion can have started a bridge. */
export const knownT3Homes = Effect.fn("BridgeEnd.knownT3Homes")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = installedPaths(yield* CompanionHost, path);
  const list = Effect.gen(function* () {
    if ((yield* entryAt(paths.versions)) === null) return [];
    return yield* fileSystem.readDirectory(paths.versions);
  });
  const versions = (yield* onPath(paths.versions, list)).filter(isVersionId);
  const homes: Array<string> = [];
  for (const file of [
    ...versions.map((version) => path.join(paths.versions, version, CONFIG_FILE_NAME)),
    paths.manualConfig,
  ]) {
    const settings = yield* readSettingsAt(file).pipe(Effect.orElseSucceed(() => null));
    if (settings !== null) homes.push(settings.t3Home);
  }
  return homes;
});

/** The command line of one process. Empty if it has ended. */
const commandLine = (pid: number) =>
  runCommand({
    program: "ps",
    command: PS,
    args: ["-ww", "-o", "command=", "-p", String(pid)],
    timeout: "10 seconds",
  }).pipe(Effect.map(({ stdout }) => stdout.trim()));

const endBridge = Effect.fnUntraced(function* (t3Home: string, keptRoots: ReadonlyArray<string>) {
  const host = yield* CompanionHost;
  const path = yield* Path.Path;
  const record = yield* readBridgeRecord({ host, t3Home });
  if (record === null) return;
  const status = yield* readBridgeStatus(record.controlSocket);
  if (!isSameInstance(record, status.service)) return;
  const command = yield* commandLine(record.pid);
  const isOurs = (yield* rootSpellings).some((root) => command.includes(`${root}/`));
  const isKept = keptRoots.some((root) => command.includes(path.join(root, BRIDGE_SCRIPT)));
  if (!isOurs || isKept) return;
  // The instance ID makes sure that a successor, which can be another Yoyo, keeps running.
  yield* callControlSocket({
    socketPath: record.controlSocket,
    line: encodeStop({ op: "stop", version: 1, instanceId: record.instanceId }),
    reply: Stopped,
    timeout: "5 seconds",
  }).pipe(Effect.ignore);
  yield* commandLine(record.pid).pipe(
    Effect.repeat({ while: (now) => now === command, schedule: Schedule.spaced("200 millis") }),
  );
});

/**
 * Ends the bridges that run from our folder, and waits for them. `keep` is the plugin folder of the
 * one that may stay. A bridge that does not answer or takes too long keeps running.
 */
export const endBridges = Effect.fn("BridgeEnd.end")(function* (input: {
  readonly t3Homes: ReadonlyArray<string>;
  readonly keep: string | null;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const { bridgeEndLimitMs } = yield* CompanionHost;
  const resolve = (folder: string) =>
    fileSystem.realPath(folder).pipe(Effect.orElseSucceed(() => folder));
  const t3Homes = new Set(yield* Effect.forEach(input.t3Homes, resolve));
  const keptRoots = input.keep === null ? [] : [input.keep, yield* resolve(input.keep)];
  yield* Effect.forEach(t3Homes, (t3Home) => endBridge(t3Home, keptRoots).pipe(Effect.ignore), {
    concurrency: "unbounded",
    discard: true,
  }).pipe(Effect.timeoutOption(bridgeEndLimitMs));
});

/**
 * The versions that another running process names, such as a bridge that still ends or the script of
 * a coordinator. All of them if that can't be found out.
 */
export const versionsInUse = Effect.fn("BridgeEnd.versionsInUse")(function* (
  versions: ReadonlyArray<string>,
) {
  if (versions.length === 0) return [];
  const { pid } = yield* CompanionHost;
  const roots = yield* rootSpellings;
  const list = yield* runCommand({
    program: "ps",
    command: PS,
    args: ["-axww", "-o", "pid=,command="],
    timeout: "10 seconds",
    maxOutputBytes: PROCESS_LIST_LIMIT_BYTES,
  }).pipe(Effect.option);
  if (list._tag === "None" || list.value.exitCode !== 0) return versions;
  const others = list.value.stdout.split("\n").filter((line) => Number.parseInt(line, 10) !== pid);
  return versions.filter((version) =>
    roots.some((root) => others.some((line) => line.includes(`${root}/versions/${version}`))),
  );
});
