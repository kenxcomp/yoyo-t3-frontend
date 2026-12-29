import type { AttemptRow } from "./attempts";
import type { DeliveryPhase } from "./delivery";
import type { ClickedRequest, Subject } from "./subject";

export const PROOF_READS = 2;
export const RUN_SETTLES_AFTER_MS = 10_000;

/** What was seen of a message since it was sent. */
export interface Proof {
  /** T3 has accepted the message, or its thread shows it. */
  readonly found: boolean;
  readonly runEndedAt: number | null;
  /** Complete reads after the run that show no record. */
  readonly unrecorded: number;
  /** Complete reads with another thread or epoch of the hub. */
  readonly moved: number;
  /** Complete reads that do not list the item or the request. */
  readonly absent: number;
  /** How many candidates of a retry the last read showed as not started. */
  readonly pending: number;
}
export const NO_PROOF: Proof = {
  found: false,
  runEndedAt: null,
  unrecorded: 0,
  moved: 0,
  absent: 0,
  pending: 0,
};

export const hasHubMoved = ({ moved }: Proof): boolean => moved >= PROOF_READS;

export interface Evidence {
  readonly subject: Subject;
  readonly row: AttemptRow;
  readonly phase: DeliveryPhase;
  readonly proof: Proof;
  readonly clickedRequest: ClickedRequest;
  /** False if the text is gone, so that the same attempt can only be entered again. */
  readonly hasText: boolean;
}
export type Judgment = Pick<Evidence, "phase" | "proof">;

export const isAfterRun = (proof: Proof, startedAt: number, settlesAfter: number) =>
  proof.runEndedAt !== null && startedAt >= proof.runEndedAt + settlesAfter;
