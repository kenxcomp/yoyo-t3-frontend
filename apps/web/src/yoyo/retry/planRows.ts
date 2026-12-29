import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * A `session.plan`: under `planKey` from before its first `POST` until its outcome is known, then
 * under `sessionKey` until its message has taken over the folder. It has no text, name or credential.
 */
export const PlanRow = Schema.Struct({
  operationId: Schema.String,
  instanceId: Schema.String,
  checkoutId: Schema.String,
  threadId: Schema.String,
  /** The digest of the folder in which the conversation worked. */
  folder: Schema.String,
  /** The session that it has made. Null under `planKey`. */
  sessionId: Schema.NullOr(Schema.String),
  /** Milliseconds since the epoch, before the last `POST` of this operation. */
  at: Schema.Number,
});
export type PlanRow = typeof PlanRow.Type;

export class PlanRowsFailed extends Schema.TaggedError<PlanRowsFailed>()("PlanRowsFailed", {
  cause: Schema.optional(Schema.Defect()),
}) {}

/** The rows that all windows of the app share. A key is a `planKey` or a `sessionKey`. */
export class PlanRows extends Context.Service<
  PlanRows,
  {
    /** It leaves out what it can't read. Only `update` can say that there is no row. */
    readonly all: Effect.Effect<ReadonlyMap<string, PlanRow>, PlanRowsFailed>;
    /**
     * One step under the lock of this key: `change` gets the row as it is now, and what it
     * returns is written. Null removes the row. Gives the row after the step.
     */
    readonly update: (
      key: string,
      change: (current: PlanRow | null) => PlanRow | null,
    ) => Effect.Effect<PlanRow | null, PlanRowsFailed>;
  }
>()("@t3tools/web/yoyo/retry/planRows") {}

/** The one open plan of a conversation. */
export const planKey = (environmentId: string, threadId: string): string =>
  JSON.stringify([environmentId, threadId]);

/**
 * A planned session whose message was not sent. Such a row is never removed by age: nothing else
 * knows for which folder the session was planned.
 */
export const sessionKey = (environmentId: string, threadId: string, sessionId: string): string =>
  JSON.stringify([environmentId, threadId, sessionId]);
