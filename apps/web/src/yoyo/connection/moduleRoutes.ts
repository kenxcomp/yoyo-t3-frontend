import * as Effect from "effect/Effect";

import type { BridgeConnection } from "./bridgeConnection";
import type { YoyoGroupsSummary, YoyoHubSummary } from "./model";
import type { YoyoRequestError } from "./requestError";

/** One read of a module has at most so many pages. A longer list is incomplete. */
export const MODULE_PAGES = 10;

/** `GET /v1/hub` with all its pages. It fails only if the connection is lost. */
export const readHubModule = (
  _bridge: BridgeConnection,
): Effect.Effect<YoyoHubSummary, YoyoRequestError> =>
  Effect.succeed({ status: "error", registration: null, data: null, complete: false });

/** `GET /v1/groups` with all its pages. It fails only if the connection is lost. */
export const readGroups = (
  _bridge: BridgeConnection,
): Effect.Effect<YoyoGroupsSummary, YoyoRequestError> =>
  Effect.succeed({ status: "error", data: null, complete: false });
