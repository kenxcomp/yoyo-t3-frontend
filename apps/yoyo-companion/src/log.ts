import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { CompanionHost } from "./CompanionHost.ts";
import {
  entryAt,
  PRIVATE_FILE,
  PRIVATE_FOLDER,
  readOwnFile,
  writeFileAtomically,
} from "./files.ts";
import { installedPaths } from "./installedPaths.ts";

const LOG_LIMIT_BYTES = 1024 * 1024;

const EVENTS = [
  "started",
  "stopped",
  "endpoint_published",
  "endpoint_failed",
  "pairing_approved",
  "pairing_refused",
  "pairing_ended",
  "lease_issued",
  "lease_ended",
  "connect_failed",
] as const;
type CompanionEvent = (typeof EVENTS)[number];
const UNEXPECTED = "unexpected_log";

/** The log holds names of events and closed codes only, never an error, a path or an identifier. */
export const logEvent = (event: CompanionEvent, code?: string) =>
  Effect.logInfo(code === undefined ? event : `${event} ${code}`);

const EVENT_LINE = /^[a-z_]+(?: [a-z_]+)?$/u;

/** Anything that did not come from `logEvent` could hold more than a code. */
const eventLogger = Logger.make<unknown, string>(({ date, message }) => {
  const parts = Array.isArray(message) ? message : [message];
  const [text] = parts;
  const isEvent = parts.length === 1 && typeof text === "string" && EVENT_LINE.test(text);
  return `${date.toISOString()} ${isEvent ? text : UNEXPECTED}`;
});

const LOG_LINE = new RegExp(
  `^\\d{4}-\\d{2}-\\d{2}T[\\d:]{8}\\.\\d{3}Z (?:${[...EVENTS, UNEXPECTED].join("|")})(?: [a-z_]+)?$`,
  "u",
);
const READABLE_LOG = { maxBytes: 16 * LOG_LIMIT_BYTES };

/** Whether each line of the file is one of ours. The last one can be cut. */
export const isOwnLog = Effect.fnUntraced(function* (log: string) {
  const text = yield* readOwnFile(log, READABLE_LOG).pipe(Effect.orElseSucceed(() => null));
  if (text === null) return false;
  const lines = text.split("\n");
  const rest = lines.pop() ?? "";
  return lines.every((line) => LOG_LINE.test(line)) && /^[\w:. -]{0,80}$/u.test(rest);
});

const cutLog = Effect.fnUntraced(function* (log: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const size = Number((yield* fileSystem.lstat(log)).size);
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
    if ((yield* entryAt(log)) !== null) {
      // Better no log than lines in a file of somebody else.
      if (!(yield* isOwnLog(log))) return Logger.layer([]);
      yield* cutLog(log);
    }
    return Logger.layer([Logger.toFile(eventLogger, log, { mode: PRIVATE_FILE })]);
  }),
);
