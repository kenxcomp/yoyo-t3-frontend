import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { CompanionHost } from "./CompanionHost.ts";
import { entryAt, PRIVATE_FILE, PRIVATE_FOLDER, writeFileAtomically } from "./files.ts";
import { installedPaths } from "./installedPaths.ts";

const LOG_LIMIT_BYTES = 1024 * 1024;

type CompanionEvent =
  | "started"
  | "stopped"
  | "endpoint_published"
  | "endpoint_failed"
  | "pairing_approved"
  | "pairing_refused"
  | "pairing_ended"
  | "lease_issued"
  | "lease_ended"
  | "connect_failed";

/** The log holds names of events and closed codes only, never an error, a path or an identifier. */
export const logEvent = (event: CompanionEvent, code?: string) =>
  Effect.logInfo(code === undefined ? event : `${event} ${code}`);

const EVENT_LINE = /^[a-z_]+(?: [a-z_]+)?$/u;

/** Anything that did not come from `logEvent` could hold more than a code. */
const eventLogger = Logger.make<unknown, string>(({ date, message }) => {
  const parts = Array.isArray(message) ? message : [message];
  const [text] = parts;
  const isEvent = parts.length === 1 && typeof text === "string" && EVENT_LINE.test(text);
  return `${date.toISOString()} ${isEvent ? text : "unexpected_log"}`;
});

const FIRST_LINE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z [a-z_]+/u;
/** Whether the file starts like a log of ours, or is empty. */
export const isOwnLog = Effect.fnUntraced(function* (log: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  if ((yield* entryAt(log))?.type !== "File") return false;
  const start = yield* Effect.scoped(
    fileSystem
      .open(log, { flag: "r", noFollow: true })
      .pipe(Effect.flatMap((file) => file.readAlloc(64))),
  );
  return Option.match(start, {
    onNone: () => true,
    onSome: (bytes) => FIRST_LINE.test(new TextDecoder().decode(bytes)),
  });
});

const cutLog = Effect.fnUntraced(function* (log: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const info = yield* entryAt(log);
  if (info === null) return;
  if (info.type !== "File") return yield* fileSystem.remove(log);
  const size = Number(info.size);
  if (size <= LOG_LIMIT_BYTES) return;
  const tail = yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fileSystem.open(log, { flag: "r", noFollow: true });
      yield* file.seek(BigInt(size - LOG_LIMIT_BYTES), "start");
      return yield* file.readAlloc(LOG_LIMIT_BYTES);
    }),
  );
  if (Option.isNone(tail)) return;
  const line = tail.value.indexOf(0x0a) + 1;
  yield* writeFileAtomically(log, tail.value.subarray(line), PRIVATE_FILE);
});

/** Writes the events of `serve` to the installed log, which starts with at most 1 MiB. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const { log, logs } = installedPaths(yield* CompanionHost, yield* Path.Path);
    yield* fileSystem.makeDirectory(logs, { recursive: true, mode: PRIVATE_FOLDER });
    yield* cutLog(log);
    return Logger.layer([Logger.toFile(eventLogger, log, { mode: PRIVATE_FILE })]);
  }),
);
