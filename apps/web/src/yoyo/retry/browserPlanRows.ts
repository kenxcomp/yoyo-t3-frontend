import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PlanRow, PlanRows, PlanRowsFailed } from "./planRows";

/** Not shared with the store of the deliveries: the rows differ, and each has its own version. */
const PREFIX = "t3code:yoyo-retry-plans:v1:";
const LOCK_LIMIT = "5 seconds";

const RowText = Schema.fromJsonString(PlanRow);
const decodeRow = Schema.decodeUnknownOption(RowText);
const encodeRow = Schema.encodeSync(RowText);

const readRow = (key: string): PlanRow | null => {
  const text = localStorage.getItem(PREFIX + key);
  if (text === null) return null;
  const row = Option.getOrNull(decodeRow(text));
  // It can belong to a plan that is still open, so no other one may start over it.
  if (row === null) throw new Error("The stored plan is unreadable.");
  return row;
};

const writeRow = (key: string, row: PlanRow | null) => {
  if (row === null) {
    localStorage.removeItem(PREFIX + key);
    return;
  }
  const text = encodeRow(row);
  localStorage.setItem(PREFIX + key, text);
  if (localStorage.getItem(PREFIX + key) !== text) throw new Error("The plan was not stored.");
};

/** The rows in `localStorage`, with one Web Lock for each key. */
export const layer = Layer.succeed(PlanRows, {
  all: Effect.try({
    try: () => {
      const rows = new Map<string, PlanRow>();
      for (let index = 0; index < localStorage.length; index += 1) {
        const name = localStorage.key(index);
        if (name === null || !name.startsWith(PREFIX)) continue;
        const row = Option.getOrNull(decodeRow(localStorage.getItem(name)));
        if (row !== null) rows.set(name.slice(PREFIX.length), row);
      }
      return rows;
    },
    catch: (cause) => new PlanRowsFailed({ cause }),
  }),
  update: Effect.fn("PlanRows.update")((key, change) =>
    Effect.tryPromise({
      try: async (signal) =>
        await navigator.locks.request(PREFIX + key, { signal }, async () => {
          const current = readRow(key);
          const next = change(current);
          if (next !== current) writeRow(key, next);
          return next;
        }),
      catch: (cause) => new PlanRowsFailed({ cause }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: LOCK_LIMIT,
        orElse: () => Effect.fail(new PlanRowsFailed({})),
      }),
    ),
  ),
});
