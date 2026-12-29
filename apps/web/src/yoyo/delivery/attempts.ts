import { HubRequest } from "@t3tools/yoyo-link/hub";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const AttemptEnd = Schema.Literals([
  "not_sent",
  "recorded",
  /** The run ended, and the item is still open without a reply on the way. */
  "not_recorded",
  /** The hub moved to another thread or epoch before it recorded the message. */
  "hub_moved",
  /** The run that shows an item has ended. */
  "shown",
  "outdated",
  /** It left the hub's lists, and nothing says how it ended. */
  "unlisted",
  /** Only of a retry. */
  "partly",
  "closed",
]);
export type AttemptEnd = typeof AttemptEnd.Type;

/** The last attempt of one logical key. It has no text, link, name or credential. */
export const AttemptRow = Schema.Struct({
  attempt: Schema.Int,
  threadId: Schema.String,
  epoch: Schema.NullOr(Schema.String),
  commandId: Schema.String,
  messageId: Schema.String,
  /** Milliseconds since the epoch. */
  sentAt: Schema.Number,
  ended: Schema.NullOr(AttemptEnd),
  /** What a request asked for at the click. Only for `continue`. */
  continuation: Schema.optional(HubRequest.fields.continuation),
  /** The digest of the folder that a retry was planned for. Only for `retry`. */
  folder: Schema.optional(Schema.String),
});
export type AttemptRow = typeof AttemptRow.Type;

/**
 * Another window can send the same attempt again. T3 takes it once, so an arrival counts for all of
 * its sends. That it did not arrive, and which text it had, is known only of one send.
 */
export const isSameSend = (
  left: Pick<AttemptRow, "attempt" | "threadId" | "sentAt">,
  right: Pick<AttemptRow, "attempt" | "threadId" | "sentAt">,
): boolean =>
  left.attempt === right.attempt &&
  left.threadId === right.threadId &&
  left.sentAt === right.sentAt;

export class AttemptStoreFailed extends Schema.TaggedError<AttemptStoreFailed>()(
  "AttemptStoreFailed",
  { cause: Schema.optional(Schema.Defect()) },
) {}

/** The rows that all windows of the app share. A key is `attemptKey(environmentId, key)`. */
export class AttemptStore extends Context.Service<
  AttemptStore,
  {
    readonly all: Effect.Effect<ReadonlyMap<string, AttemptRow>, AttemptStoreFailed>;
    /**
     * One step under the lock of this key: `change` gets the row as it is now, and what it
     * returns is written. Null keeps the row. Gives the row after the step.
     */
    readonly update: (
      key: string,
      change: (current: AttemptRow | null) => AttemptRow | null,
    ) => Effect.Effect<AttemptRow | null, AttemptStoreFailed>;
    readonly remove: (key: string) => Effect.Effect<void, AttemptStoreFailed>;
  }
>()("@t3tools/web/yoyo/delivery/attempts/AttemptStore") {}

export const attemptKey = (environmentId: string, key: string): string =>
  JSON.stringify([environmentId, key]);
