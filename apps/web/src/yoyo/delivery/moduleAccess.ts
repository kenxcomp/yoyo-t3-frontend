import type { BridgeEnvelope, BridgeStatus } from "@t3tools/yoyo-link/bridge";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { YoyoGroupsSummary, YoyoHubSummary } from "../connection/model";

export type ModuleName = "hub" | "groups";

const WITH_DATA: ReadonlySet<BridgeStatus> = new Set(["ok", "empty", "missing", "partial"]);
/** The data of every other status is a placeholder, and proves nothing. */
export const isReadable = (status: BridgeStatus): boolean => WITH_DATA.has(status);

/** One read of a module with all its pages. */
export type ModuleRead = {
  /** Milliseconds since the epoch, before the first page. */
  readonly startedAt: number;
} & (
  | { readonly module: "hub"; readonly summary: YoyoHubSummary }
  | { readonly module: "groups"; readonly summary: YoyoGroupsSummary }
);

export interface ModuleAccess {
  /** The last hub of the ready connection. Null while there is none. */
  readonly hub: () => YoyoHubSummary | null;
  /** A read that starts after this call. Null without a connection. */
  readonly read: (module: ModuleName) => Effect.Effect<ModuleRead | null>;
  /** Every read of a ready connection, whoever has asked for it. */
  readonly listen: (observer: (read: ModuleRead) => Effect.Effect<void>) => void;
  /** An action that changes nothing. Null without a readable answer. */
  readonly ask: (
    module: ModuleName,
    fields: { readonly action: string } & Record<string, string | object>,
  ) => Effect.Effect<BridgeEnvelope | null>;
}

/**
 * The modules of the bridge, as the session gives them to its deliveries. A reference and not a
 * service, because the type of `makeDeliveries` names no bridge. Without a session nothing is
 * connected, so nothing is ever sent.
 */
export const CurrentModules = Context.Reference<ModuleAccess>(
  "@t3tools/web/yoyo/delivery/moduleAccess/CurrentModules",
  {
    defaultValue: () => ({
      hub: () => null,
      read: () => Effect.succeed(null),
      listen: () => undefined,
      ask: () => Effect.succeed(null),
    }),
  },
);
