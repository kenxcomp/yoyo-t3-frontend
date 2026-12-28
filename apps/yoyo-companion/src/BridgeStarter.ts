import type { BridgeService } from "@t3tools/yoyo-link/bridge";
import { UnavailableReason } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class BridgeUnavailable extends Schema.TaggedError<BridgeUnavailable>()(
  "BridgeUnavailable",
  { reason: UnavailableReason, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `The bridge is not available (${this.reason}).`;
  }
}

/** Runs the bridge's own `start` command. */
export class BridgeStarter extends Context.Service<
  BridgeStarter,
  { readonly start: Effect.Effect<BridgeService, BridgeUnavailable> }
>()("@t3tools/yoyo-companion/BridgeStarter") {}
