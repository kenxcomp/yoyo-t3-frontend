import { BridgeErrorCode } from "@t3tools/yoyo-link/bridge";
import * as Schema from "effect/Schema";

/** It has only a closed code. A cause could hold a header or a response. */
export class YoyoRequestError extends Schema.TaggedError<YoyoRequestError>()("YoyoRequestError", {
  reason: Schema.Union([
    BridgeErrorCode,
    Schema.Literals(["not_connected", "network", "timed_out", "invalid_response"]),
  ]),
}) {}
