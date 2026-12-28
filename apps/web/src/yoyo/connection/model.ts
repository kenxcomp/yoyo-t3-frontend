import type { BridgeCapability, BridgeContexts, BridgeStatus } from "@t3tools/yoyo-link/bridge";
import type { UnavailableReason } from "@t3tools/yoyo-link/companion";

export type ApprovalStep =
  | "queued"
  | "waiting"
  | "declined"
  | "timed_out"
  | "dialog_failed"
  | "capacity"
  /** The companion has a new key. The next dialog needs a click. */
  | "companion_restarted"
  /** The companion no longer knows this window. The next dialog needs a click. */
  | "pairing_ended";

export type OfflineReason =
  /** No endpoint file: the companion is not running, or it does not know this frontend. */
  | "companion_missing"
  | "endpoint_invalid"
  /** The frontend comes from a development server, which the companion does not support. */
  | "development_server"
  | "companion_unreachable"
  /** A message was not signed by the pinned key, or not for this window. */
  | "companion_untrusted"
  | "bridge_unreachable"
  | "invalid_response"
  | "contract_unsupported"
  | UnavailableReason;

export interface YoyoHubSummary {
  /** The envelope status of `GET /v1/hub`. */
  readonly status: BridgeStatus;
  /** Null if the hub could not be read. */
  readonly registration: "never" | "active" | "retired" | null;
}

export interface YoyoConnectionView {
  readonly instanceId: string;
  readonly capability: BridgeCapability;
  readonly contexts: BridgeContexts;
  readonly hub: YoyoHubSummary;
  readonly facts: "pending" | "published" | "unavailable";
}

/** What React sees. It never has a secret. */
export type YoyoSessionState =
  | { readonly status: "starting" }
  | { readonly status: "approval"; readonly step: ApprovalStep; readonly code: string | null }
  | { readonly status: "connecting" }
  | { readonly status: "ready"; readonly view: YoyoConnectionView }
  | { readonly status: "reconnecting"; readonly view: YoyoConnectionView }
  | { readonly status: "offline"; readonly since: number; readonly reason: OfflineReason };

/** A damaged or busy hub also reports `never`, so the envelope status decides too. */
export const isHubFirstUse = (hub: YoyoHubSummary): boolean =>
  hub.registration === "never" &&
  (hub.status === "missing" ||
    hub.status === "empty" ||
    hub.status === "ok" ||
    hub.status === "partial");
