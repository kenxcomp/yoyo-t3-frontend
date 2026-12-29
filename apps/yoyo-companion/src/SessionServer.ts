import { type EndpointFile, HELPER_REVISION } from "@t3tools/yoyo-link/companion";
import { generateSigningKey } from "@t3tools/yoyo-link/pairing";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { ApprovalDialog } from "./ApprovalDialog.ts";
import { BridgeControl } from "./BridgeControl.ts";
import { DesktopFrontend } from "./DesktopFrontend.ts";
import { type Connection, makeConnection } from "./session/connection.ts";
import { makeLeaseKeeper } from "./session/leaseKeeper.ts";
import { makePairings } from "./session/pairings.ts";
import { listen } from "./session/transport.ts";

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
  const dialog = yield* ApprovalDialog;
  const bridge = yield* BridgeControl;
  const frontend = yield* DesktopFrontend;
  const key = yield* generateSigningKey().pipe(
    Effect.mapError((cause) => new SessionServerError({ cause })),
  );

  // The finalizers run from the last one to the first: the port closes, every connection queues the
  // end of its lease, and then the set waits for that while it interrupts everything else.
  const fork = yield* FiberSet.makeRuntime<never, void, never>();
  const connections = new Set<Connection>();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const connection of connections) connection.close();
    }),
  );

  const pairings = makePairings({ dialog, frontend });
  const leases = makeLeaseKeeper({ key, bridge, frontend, pairings, fork });
  const port = yield* listen((socket) => {
    const connection = makeConnection(
      {
        key,
        pairings,
        leases,
        fork,
        forkCleanup: (effect) => fork(effect, { uninterruptible: true }),
      },
      socket,
    );
    connections.add(connection);
    fork(connection.run.pipe(Effect.ensuring(Effect.sync(() => connections.delete(connection)))));
  }).pipe(Effect.mapError((cause) => new SessionServerError({ cause })));

  return SessionServer.of({
    endpoint: { schema: 1, port, publicKey: key.publicKey, helper: HELPER_REVISION },
  });
});

export const layer: Layer.Layer<
  SessionServer,
  SessionServerError,
  ApprovalDialog | BridgeControl | DesktopFrontend
> = Layer.effect(SessionServer, make);
