import type { BridgeService } from "@t3tools/yoyo-link/bridge";
import type { YoyoContexts } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import type * as Redacted from "effect/Redacted";

import { type BridgeStarter, BridgeUnavailable } from "./BridgeStarter.ts";
import type { CompanionConfig } from "./CompanionConfig.ts";
import type { CompanionHost } from "./CompanionHost.ts";

/** One checked bridge instance. A lease belongs to the instance that issued it. */
export interface BridgeConnection {
  readonly service: BridgeService;
  readonly bearer: Redacted.Redacted<string>;
  readonly controlSocket: string;
}

export class BridgeControl extends Context.Service<
  BridgeControl,
  {
    /** Starts the bridge if needed and checks its discovery record. One start runs at a time. */
    readonly connect: Effect.Effect<BridgeConnection, BridgeUnavailable>;
    readonly registerContexts: (
      connection: BridgeConnection,
      contexts: YoyoContexts,
    ) => Effect.Effect<void, BridgeUnavailable>;
    readonly issueLease: (
      connection: BridgeConnection,
      input: { readonly consumerId: string; readonly frontendDigest: string },
    ) => Effect.Effect<Redacted.Redacted<string>, BridgeUnavailable>;
    readonly renewLease: (
      connection: BridgeConnection,
      lease: Redacted.Redacted<string>,
    ) => Effect.Effect<void, BridgeUnavailable>;
    readonly revokeLease: (
      connection: BridgeConnection,
      lease: Redacted.Redacted<string>,
    ) => Effect.Effect<void, BridgeUnavailable>;
  }
>()("@t3tools/yoyo-companion/BridgeControl") {}

const unavailable = Effect.fail(new BridgeUnavailable({ reason: "bridge_missing" }));

export const layer: Layer.Layer<
  BridgeControl,
  never,
  BridgeStarter | CompanionConfig | CompanionHost | FileSystem.FileSystem | Path.Path
> = Layer.succeed(
  BridgeControl,
  BridgeControl.of({
    connect: unavailable,
    registerContexts: Effect.fn("BridgeControl.registerContexts")(() => unavailable),
    issueLease: Effect.fn("BridgeControl.issueLease")(() => unavailable),
    renewLease: Effect.fn("BridgeControl.renewLease")(() => unavailable),
    revokeLease: Effect.fn("BridgeControl.revokeLease")(() => unavailable),
  }),
);
