import type { BridgeErrorCode } from "@t3tools/yoyo-link/bridge";
import * as Schema from "effect/Schema";

import type { ApprovalStep, OfflineReason } from "./model";

/** What the page shows after an end, and who starts the next attempt. */
export type Ending =
  | {
      readonly status: "offline";
      readonly reason: OfflineReason;
      /**
       * `at_once` allows one attempt without a wait if the session was ready. `later` waits for
       * the timer or the user, and `manual` only for the user.
       */
      readonly next: "at_once" | "later" | "manual";
    }
  | { readonly status: "approval"; readonly step: ApprovalStep };

export const offline = (
  reason: OfflineReason,
  next: "at_once" | "later" | "manual" = "later",
): Ending => ({ status: "offline", reason, next });
/** The user may be running the setup program right now, so these endings are looked at more often. */
export const waitsForHelper = (ending: Ending): boolean =>
  ending.status === "offline" &&
  (ending.reason === "companion_missing" || ending.reason === "helper_outdated");
export const approval = (step: ApprovalStep): Ending => ({ status: "approval", step });

/** It never leaves this folder, so its shape needs no check of its own. */
const EndingSchema = Schema.declare(
  (value): value is Ending => typeof value === "object" && value !== null && "status" in value,
);
/** Ends an attempt. It never has a cause, because one could hold a received message. */
export class AttemptEnded extends Schema.TaggedError<AttemptEnded>()("AttemptEnded", {
  ending: EndingSchema,
}) {}

export type RequestFailure =
  | BridgeErrorCode
  | "not_connected"
  | "network"
  | "timed_out"
  | "invalid_response";

const REASONS: Partial<Record<RequestFailure, OfflineReason>> = {
  network: "bridge_unreachable",
  timed_out: "bridge_unreachable",
  invalid_response: "invalid_response",
  contract_unsupported: "contract_unsupported",
  capacity: "capacity",
  busy: "bridge_busy",
};
export const offlineReason = (failure: RequestFailure): OfflineReason =>
  REASONS[failure] ?? "bridge_failed";

/** Failures after which the bearer, the lease or the instance is no longer worth anything. */
const CONNECTION_FAILURES: ReadonlySet<RequestFailure> = new Set<RequestFailure>([
  "unauthorized",
  "lease_required",
  "lease_revoked",
  "instance_changed",
  "draining",
  "network",
  "timed_out",
  "contract_unsupported",
]);
/** The end that a failed request means for the whole connection. Null if it only failed itself. */
export const connectionEnding = (failure: RequestFailure): Ending | null =>
  CONNECTION_FAILURES.has(failure)
    ? offline(offlineReason(failure), failure === "contract_unsupported" ? "manual" : "at_once")
    : null;
