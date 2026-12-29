import type { AuditSession, BridgeAudit } from "@t3tools/yoyo-link/audit";
import type { BridgeCapability, BridgeContexts, BridgeStatus } from "@t3tools/yoyo-link/bridge";
import type { UnavailableReason } from "@t3tools/yoyo-link/companion";
import type { BridgeGroups } from "@t3tools/yoyo-link/groups";
import type { BridgeHub } from "@t3tools/yoyo-link/hub";
import type { BridgeModels } from "@t3tools/yoyo-link/models";
import type { BridgeRetry } from "@t3tools/yoyo-link/retry";

import type {
  CheckoutKeys,
  ModelsTarget,
  ModuleTarget,
  RetryTarget,
  ReviewTarget,
} from "../target/target";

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
  /** The endpoint file is there, but its helper revision is below the one of this page. */
  | "helper_outdated"
  | UnavailableReason;

export interface YoyoHubSummary {
  /** The envelope status of `GET /v1/hub`. */
  readonly status: BridgeStatus;
  /** Null if the hub could not be read. */
  readonly registration: "never" | "active" | "retired" | null;
  /**
   * All pages as one. Null if they could not be decoded. A damaged hub has data too, with its
   * `groupDecisions` and the registration `never`, so `status` decides what it means.
   */
  readonly data: BridgeHub | null;
  /** False if a page is missing. A row that is not there then proves nothing. */
  readonly complete: boolean;
}

export interface YoyoGroupsSummary {
  /** The envelope status of `GET /v1/groups`. */
  readonly status: BridgeStatus;
  readonly data: BridgeGroups | null;
  readonly complete: boolean;
}

/**
 * One read of a module that belongs to a project and a conversation. A page shows it only if
 * `target` is the one that it wants, see `isSameTarget`.
 */
export interface TargetSummary<Target extends ModuleTarget, Data> {
  readonly target: Target;
  readonly status: BridgeStatus;
  readonly revision: string | null;
  /** All pages as one. Null if they could not be decoded. */
  readonly data: Data | null;
  readonly complete: boolean;
}

export interface ReviewData {
  /** The project, with `selected` for the shown session if it is not scoped. */
  readonly audit: BridgeAudit;
  /** The sessions that belong to a scope and to no project. */
  readonly scoped: ReadonlyArray<AuditSession>;
  /** The shown session with its categories. Null without one. */
  readonly shown: {
    readonly session: AuditSession;
    readonly detail: NonNullable<BridgeAudit["selected"]>;
    readonly patrols: BridgeAudit["patrols"];
  } | null;
}

export type ReviewSummary = TargetSummary<ReviewTarget, ReviewData>;
export type RetrySummary = TargetSummary<RetryTarget, BridgeRetry>;
export type ModelsSummary = TargetSummary<ModelsTarget, BridgeModels>;

/** The last read of each of these modules. Null until this bridge instance has answered once. */
export interface TargetReads {
  readonly review: ReviewSummary | null;
  readonly retry: RetrySummary | null;
  readonly models: ModelsSummary | null;
}

export const NO_TARGET_READS: TargetReads = { review: null, retry: null, models: null };

/** `runs_only`: T3 has no model to run, but the bridge knows the rounds. */
export type PublishedFacts =
  | "published"
  | "runs_only"
  | "catalog_only"
  /** T3 has no models and the conversation no runs, so there was nothing to send. */
  | "nothing"
  | "unavailable";
export type FactsState = "pending" | PublishedFacts;

export interface YoyoConnectionView {
  readonly instanceId: string;
  readonly capability: BridgeCapability;
  readonly contexts: BridgeContexts;
  /** Under which key this window remembers what belongs to a checkout. */
  readonly checkoutKeys: CheckoutKeys;
  readonly hub: YoyoHubSummary;
  /** Null until they were read once from this bridge instance. */
  readonly groups: YoyoGroupsSummary | null;
  readonly targets: TargetReads;
  readonly facts: FactsState;
}

/** What React sees. It never has a secret. */
export type YoyoSessionState =
  | { readonly status: "starting" }
  | { readonly status: "approval"; readonly step: ApprovalStep; readonly code: string | null }
  | { readonly status: "connecting" }
  | { readonly status: "ready"; readonly view: YoyoConnectionView }
  | { readonly status: "reconnecting"; readonly view: YoyoConnectionView }
  | {
      readonly status: "offline";
      readonly since: number;
      readonly reason: OfflineReason;
      /** Whether this window was connected at least once since it loaded. */
      readonly wasConnected: boolean;
    };

/** A record that can't be read hides its tasks, so without this a missing task proves nothing. */
export const listsEveryTask = ({ status, complete }: YoyoGroupsSummary): boolean =>
  complete && status !== "partial";

/** A damaged or busy hub also reports `never`, so the envelope status decides too. */
export const isHubFirstUse = (hub: YoyoHubSummary): boolean =>
  hub.registration === "never" &&
  (hub.status === "missing" ||
    hub.status === "empty" ||
    hub.status === "ok" ||
    hub.status === "partial");
