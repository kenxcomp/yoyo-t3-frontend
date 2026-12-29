import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AttemptRow, AttemptStore, AttemptStoreFailed } from "./attempts";

/** One entry for each row, so that a lock for one key protects all that a step writes. */
const PREFIX = "t3code:yoyo-attempts:v1:";
const LOCK_LIMIT = "5 seconds";

const RowText = Schema.fromJsonString(AttemptRow);
const decodeRow = Schema.decodeUnknownOption(RowText);
const encodeRow = Schema.encodeSync(RowText);

const readRow = (key: string): AttemptRow | null => {
  const text = localStorage.getItem(PREFIX + key);
  if (text === null) return null;
  const row = Option.getOrNull(decodeRow(text));
  // Nothing may be sent while it is not known what was sent before.
  if (row === null) throw new Error("The stored attempt is unreadable.");
  return row;
};

const writeRow = (key: string, row: AttemptRow) => {
  const text = encodeRow(row);
  localStorage.setItem(PREFIX + key, text);
  if (localStorage.getItem(PREFIX + key) !== text) throw new Error("The attempt was not stored.");
};

/** Without Web Locks two windows could reserve one attempt with different threads. */
const underLock = <A>(key: string, step: () => A) =>
  Effect.tryPromise({
    try: async (signal) =>
      await navigator.locks.request(PREFIX + key, { signal }, async () => step()),
    catch: (cause) => new AttemptStoreFailed({ cause }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: LOCK_LIMIT,
      orElse: () => Effect.fail(new AttemptStoreFailed({})),
    }),
  );

/** `localStorage` under a Web Lock for each key. */
export const layer = Layer.succeed(AttemptStore, {
  all: Effect.try({
    try: () => {
      const rows = new Map<string, AttemptRow>();
      for (let index = 0; index < localStorage.length; index += 1) {
        const name = localStorage.key(index);
        if (name === null || !name.startsWith(PREFIX)) continue;
        const row = Option.getOrNull(decodeRow(localStorage.getItem(name)));
        if (row !== null) rows.set(name.slice(PREFIX.length), row);
      }
      return rows;
    },
    catch: (cause) => new AttemptStoreFailed({ cause }),
  }),
  update: Effect.fn("AttemptStore.update")((key, change) =>
    underLock(key, () => {
      const current = readRow(key);
      const next = change(current);
      if (next === null) return current;
      writeRow(key, next);
      return next;
    }),
  ),
  remove: Effect.fn("AttemptStore.remove")((key) =>
    underLock(key, () => localStorage.removeItem(PREFIX + key)),
  ),
});
