import {
  type BridgeCapability,
  BridgeConsumer,
  BridgeContexts,
  BridgeFactsAccepted,
  BridgeInstruction,
} from "@t3tools/yoyo-link/bridge";
import { BridgeOperation } from "@t3tools/yoyo-link/operations";
import * as Effect from "effect/Effect";

import { bridgeBody, type BridgeConnection } from "./bridgeConnection";
import { YoyoRequestError } from "./requestError";

/** The hello of this window. Its ID must be the one that the lease was issued for. */
export const sayHello = (
  bridge: BridgeConnection,
  consumerId: string,
): Effect.Effect<BridgeCapability, YoyoRequestError> =>
  bridge
    .read(
      {
        method: "POST",
        path: "/v1/consumer",
        body: bridgeBody(bridge.instanceId, { consumerId }),
      },
      BridgeConsumer,
    )
    .pipe(Effect.map(({ data }) => data.capability));

/** The bridge keeps at most 200 repositories and gives 100 for each page. */
const CONTEXT_PAGES = 2;

export const readContexts = Effect.fnUntraced(function* (bridge: BridgeConnection) {
  const repositories: Array<BridgeContexts["repositories"][number]> = [];
  let query = "";
  for (let page = 0; page < CONTEXT_PAGES; page += 1) {
    const { data, nextCursor } = yield* bridge.read(
      { method: "GET", path: `/v1/contexts${query}` },
      BridgeContexts,
    );
    repositories.push(...data.repositories);
    if (nextCursor === null) break;
    query = `?cursor=${encodeURIComponent(nextCursor)}`;
  }
  return { repositories } satisfies BridgeContexts;
});

export const postFacts = (bridge: BridgeConnection, body: string) =>
  bridge.read({ method: "POST", path: "/v1/contexts", body }, BridgeFactsAccepted);

export const readEnableInstruction = Effect.fnUntraced(function* (bridge: BridgeConnection) {
  const { data } = yield* bridge.read(
    {
      method: "POST",
      path: "/v1/hub/action",
      body: bridgeBody(bridge.instanceId, { action: "enable.instruction", target: {}, params: {} }),
    },
    BridgeInstruction,
  );
  if (data.instruction.text === null) {
    return yield* new YoyoRequestError({ reason: "invalid_response" });
  }
  return data.instruction.text;
});

export const readOperation = (bridge: BridgeConnection, operationId: string) =>
  bridge
    .read(
      { method: "GET", path: `/v1/operations/${encodeURIComponent(operationId)}` },
      BridgeOperation,
    )
    .pipe(Effect.map(({ data }) => data.operation));
