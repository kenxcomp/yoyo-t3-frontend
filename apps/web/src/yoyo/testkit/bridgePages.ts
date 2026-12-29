import type { BridgeEnvelope } from "@t3tools/yoyo-link/bridge";
import * as Effect from "effect/Effect";

import type { BridgeConnection } from "../connection/bridgeConnection";
import { hubData } from "./fixtures";

export const nextPath = "/v1/hub?cursor=next%2B%2F%3D";
export function page(
  revision: string,
  data = hubData(),
  nextCursor: string | null = null,
): BridgeEnvelope {
  return { version: 1, status: "ok", revision, data, nextCursor };
}

export function bridgeWithPages(...replies: BridgeEnvelope[]) {
  const paths: string[] = [];
  const fake = {
    request: (({ path }) =>
      Effect.sync(() => {
        const reply = replies[paths.length];
        paths.push(path);
        if (!reply) throw new Error(`Unexpected bridge request: ${path}`);
        return reply;
      })) satisfies BridgeConnection["request"],
  };
  // The reader's full port is frozen, but its contract permits only request.
  return { bridge: fake as unknown as BridgeConnection, paths };
}
