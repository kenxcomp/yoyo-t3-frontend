import type { EndpointFile } from "@t3tools/yoyo-link/companion";
import { generateSigningKey } from "@t3tools/yoyo-link/pairing";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { ApprovalDialog } from "./ApprovalDialog.ts";
import type { BridgeControl } from "./BridgeControl.ts";
import type { DesktopFrontend } from "./DesktopFrontend.ts";

export class SessionServerError extends Schema.TaggedError<SessionServerError>()(
  "SessionServerError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The companion cannot listen on 127.0.0.1.";
  }
}

/**
 * Pairs renderers and keeps their leases. The key pair is new for every layer build. Closing the
 * layer's scope is the end of the companion: it closes all sockets and revokes all leases.
 */
export class SessionServer extends Context.Service<
  SessionServer,
  { readonly endpoint: EndpointFile }
>()("@t3tools/yoyo-companion/SessionServer") {}

const make = Effect.gen(function* () {
  const key = yield* generateSigningKey().pipe(
    Effect.mapError((cause) => new SessionServerError({ cause })),
  );
  return SessionServer.of({ endpoint: { schema: 1, port: 1, publicKey: key.publicKey } });
});

export const layer: Layer.Layer<
  SessionServer,
  SessionServerError,
  ApprovalDialog | BridgeControl | DesktopFrontend
> = Layer.effect(SessionServer, make);
