import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ApprovalDialog from "./ApprovalDialog.ts";
import * as BridgeControl from "./BridgeControl.ts";
import * as BridgeStarter from "./BridgeStarter.ts";
import * as CompanionConfig from "./CompanionConfig.ts";
import * as DesktopFrontend from "./DesktopFrontend.ts";
import * as EndpointPublisher from "./EndpointPublisher.ts";
import * as Log from "./log.ts";
import * as SessionServer from "./SessionServer.ts";

const layerServices = Layer.mergeAll(SessionServer.layer, EndpointPublisher.layer).pipe(
  Layer.provide(BridgeControl.layer),
  Layer.provide([DesktopFrontend.layer, BridgeStarter.layer, ApprovalDialog.layer]),
  Layer.provide(CompanionConfig.layer),
  Layer.provideMerge(Log.layer),
);

/** The resident process. It runs until a signal interrupts it. */
export const serve = Effect.gen(function* () {
  // A crash can have left an endpoint file that names a key which nobody has any more.
  yield* EndpointPublisher.retractEndpoint.pipe(Effect.ignore);
  const { endpoint } = yield* SessionServer.SessionServer;
  const publisher = yield* EndpointPublisher.EndpointPublisher;
  yield* Log.logEvent("started");
  return yield* publisher.keepPublished(endpoint);
}).pipe(
  Effect.ensuring(Log.logEvent("stopped")),
  Effect.provide(layerServices),
  Effect.scoped,
  Effect.withSpan("Companion.serve"),
);
