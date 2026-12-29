import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { knownOr } from "./lenient.ts";

/** What a crash has left in the repository. The bridge removes none of it. */
const Leftover = Schema.Struct({ kind: Schema.String, name: Schema.String });

export const BridgeOperation = Schema.Struct({
  operation: Schema.Struct({
    operationId: Schema.String,
    module: Schema.String,
    action: Schema.String,
    state: knownOr(["completed", "pending", "refused", "failed", "interrupted", "uncertain"]),
    result: Schema.Json,
    error: Schema.NullOr(Schema.Struct({ code: Schema.String, message: Schema.String })),
    leftovers: Schema.Array(Leftover).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    /** Only of an adoption: the ways on, in the order of the bridge. */
    offers: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  }),
});
export type BridgeOperation = typeof BridgeOperation.Type;

/** What the answer to a write has beside its operation. */
export const BridgeWriteAnswer = Schema.Struct({
  ...BridgeOperation.fields,
  /** The owner's reason for `owner_refused`. It is English, or Chinese as the owner wrote it. */
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** For `dispatcher_context`: a T3 link or a thread ID of the lead. */
  link: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type BridgeWriteAnswer = typeof BridgeWriteAnswer.Type;
