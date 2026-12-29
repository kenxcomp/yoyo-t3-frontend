import type { BridgeHub } from "@t3tools/yoyo-link/hub";

import type { AttemptEnd, AttemptRow } from "./attempts";
import type { DeliveryPhase } from "./delivery";
import type { ModuleRead } from "./moduleAccess";
import {
  type ClickedRequest,
  findTask,
  hasNewQuestion,
  labelNumber,
  labelOf,
  numberOf,
  openItems,
  type Subject,
} from "./subject";
import type { MessageLookup } from "./threads";

const PROOF_READS = 2;
const RUN_SETTLES_AFTER_MS = 10_000;
/** A lead hands the cleanup on, so its record comes later than the end of its run. */
const CLEANUP_SETTLES_AFTER_MS = 2 * 60_000;
const SLOW_AFTER_MS = 2 * 60_000;

/** The known reasons of a task that has no cleanup on its way. One of a later bridge may be one. */
const WITHOUT_CLEANUP: ReadonlySet<string> = new Set([
  "decision_open",
  "worker_active",
  "finished",
  "no_evidence",
]);
export const isCleanupFree = (task: {
  readonly reason: { readonly code: string };
  readonly settle: { readonly available: boolean };
}): boolean => task.settle.available && WITHOUT_CLEANUP.has(task.reason.code);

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
}
export const NO_PROOF: Proof = {
  found: false,
  runEndedAt: null,
  unrecorded: 0,
  moved: 0,
  absent: 0,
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

/** The row's reason for a phase that ends its attempt. */
export const endOf = (phase: DeliveryPhase): AttemptEnd | null => {
  switch (phase.status) {
    case "not_sent":
      return "not_sent";
    case "recorded":
    case "sent":
      return "recorded";
    case "not_recorded":
      return phase.reason === "hub_moved" ? "hub_moved" : "not_recorded";
    case "show_ended":
      return "shown";
    case "outdated":
      return "outdated";
    case "no_longer_listed":
      return "unlisted";
    case "partly":
    case "closed":
      return phase.status;
    case "sending":
    case "refused_now":
    case "unknown":
    case "waiting":
    case "slow":
    case "cleaning_up":
      return null;
  }
};

/** The phase that a stored end gives after a reload. */
export const phaseOfEnd = (kind: Subject["kind"], end: AttemptEnd): DeliveryPhase => {
  switch (end) {
    case "not_sent":
      return { status: "not_sent" };
    case "recorded":
      return { status: kind === "new-request" ? "sent" : "recorded" };
    case "not_recorded":
      return { status: "not_recorded", reason: "run_ended" };
    case "hub_moved":
      return { status: "not_recorded", reason: "hub_moved" };
    case "shown":
      return { status: "show_ended" };
    case "outdated":
      return { status: "outdated", reason: "closed" };
    case "unlisted":
      return { status: "no_longer_listed" };
    case "partly":
    case "closed":
      return { status: end };
  }
};

/** What one complete read says about an item or a request. */
type Finding =
  | { readonly is: "ended"; readonly phase: DeliveryPhase }
  /** Listed as it was at the click. */
  | { readonly is: "open"; readonly passedOn: boolean }
  | { readonly is: "absent" }
  | { readonly is: "unclear" };

const RECORDED: Finding = { is: "ended", phase: { status: "recorded" } };
const outdated = (reason: "changed" | "closed"): Finding => ({
  is: "ended",
  phase: { status: "outdated", reason },
});

const findAnswer = (hub: BridgeHub, version: string): Finding => {
  const number = numberOf(version);
  const ended = hub.today.filter((row) => row.kind === "item" && labelNumber(row.label) === number);
  const isRecorded =
    hub.claimed.some((item) => item.version === version) ||
    ended.some((row) => row.label === labelOf(version) && row.reason === "applied");
  if (isRecorded) return RECORDED;
  const open = openItems(hub);
  const same = open.find((item) => item.version === version);
  if (same !== undefined) return { is: "open", passedOn: same.pendingReply !== null };
  if ([...open, ...hub.claimed].some((item) => numberOf(item.version) === number)) {
    return outdated("changed");
  }
  if (ended.length > 0) return outdated("closed");
  return { is: hub.info.some((item) => numberOf(item.version) === number) ? "unclear" : "absent" };
};

const findRequest = (hub: BridgeHub, version: string, clicked: ClickedRequest): Finding => {
  const number = numberOf(version);
  const same = hub.requests.find((request) => request.version === version);
  if (same !== undefined) {
    // A value of a later bridge says neither that something has changed nor that nothing has.
    if (same.state === "unknown" || clicked.state === "unknown") return { is: "unclear" };
    if (same.state !== clicked.state || hasNewQuestion(clicked, same)) return RECORDED;
    return same.continuation === "unknown" || clicked.continuation === "unknown"
      ? { is: "unclear" }
      : { is: "open", passedOn: false };
  }
  const isRecorded =
    hub.requests.some((request) => numberOf(request.version) === number) ||
    hub.today.some(
      (row) =>
        row.kind === "request" && labelNumber(row.label) === number && row.reason === "applied",
    );
  return isRecorded ? RECORDED : { is: "absent" };
};

/** A show has no record. Only a hub that has moved can end it before its run does. */
const findShown = (hub: BridgeHub, about: Subject["about"]): Finding => {
  const isOpen =
    "item" in about
      ? openItems(hub).some((item) => item.version === about.item && item.pendingReply === null)
      : "request" in about && hub.requests.some((request) => request.version === about.request);
  return isOpen ? { is: "open", passedOn: false } : { is: "unclear" };
};

const findInHub = (hub: BridgeHub, { subject, clickedRequest }: Evidence): Finding => {
  const { about, kind } = subject;
  if (kind === "show") return findShown(hub, about);
  if (kind === "new-request") return { is: "open", passedOn: false };
  if ("item" in about) return findAnswer(hub, about.item);
  if ("request" in about) return findRequest(hub, about.request, clickedRequest);
  return { is: "unclear" };
};

const isAfterRun = (proof: Proof, startedAt: number, settlesAfter: number) =>
  proof.runEndedAt !== null && startedAt >= proof.runEndedAt + settlesAfter;

/** Nothing of this message is on its way in the module any longer. */
const withoutReply = (phase: DeliveryPhase, proof: Proof, hasText: boolean): DeliveryPhase => {
  const isOnItsWay =
    (phase.status === "waiting" && phase.passedOn) || phase.status === "cleaning_up";
  if (!isOnItsWay) return phase;
  return proof.found
    ? { status: "waiting", passedOn: false }
    : { status: "unknown", canEnterAgain: !hasText };
};

/** The hub lists what has ended since its local midnight, and drops the oldest if it is too much. */
const isInHistory = ({ historyComplete }: BridgeHub, sentAt: number, readAt: number): boolean =>
  historyComplete && sentAt >= new Date(readAt).setHours(0, 0, 0, 0);

const judgeHub = (evidence: Evidence, hub: BridgeHub, startedAt: number): Judgment => {
  const { row, subject, proof, phase, hasText } = evidence;
  const finding = findInHub(hub, evidence);
  if (finding.is === "ended") return { phase: finding.phase, proof };
  if (finding.is === "unclear") return { phase, proof: { ...proof, absent: 0, moved: 0 } };
  if (finding.is === "absent") {
    const absent = proof.absent + 1;
    const next = { ...proof, absent, moved: 0, unrecorded: 0 };
    if (absent < PROOF_READS) return { phase, proof: next };
    return {
      phase:
        subject.kind === "answer" && isInHistory(hub, row.sentAt, startedAt)
          ? { status: "outdated", reason: "closed" }
          : { status: "no_longer_listed" },
      proof: next,
    };
  }
  if (finding.passedOn) {
    return {
      // A refused message was not sent, so the reply belongs to someone else.
      phase: phase.status === "refused_now" ? phase : { status: "waiting", passedOn: true },
      proof: { ...proof, absent: 0, moved: 0, unrecorded: 0 },
    };
  }
  const { status, threadId, epoch } = hub.registration;
  const isMoved = status === "active" && (threadId !== row.threadId || epoch !== row.epoch);
  const isUnrecorded =
    subject.kind !== "show" && isAfterRun(proof, startedAt, RUN_SETTLES_AFTER_MS);
  const next = {
    ...proof,
    absent: 0,
    moved: isMoved ? proof.moved + 1 : 0,
    unrecorded: isUnrecorded ? proof.unrecorded + 1 : 0,
  };
  if (subject.kind === "new-request") {
    // Nothing records it, so a new hub proves only that the same attempt can't be entered again.
    if (hasHubMoved(next)) {
      if (phase.status === "refused_now") return { phase: { status: "not_sent" }, proof: next };
      if (phase.status === "unknown") {
        return { phase: { status: "unknown", canEnterAgain: false }, proof: next };
      }
    }
    return { phase, proof: next };
  }
  if (hasHubMoved(next)) {
    return { phase: { status: "not_recorded", reason: "hub_moved" }, proof: next };
  }
  if (next.unrecorded >= PROOF_READS) {
    return { phase: { status: "not_recorded", reason: "run_ended" }, proof: next };
  }
  return { phase: withoutReply(phase, proof, hasText), proof: next };
};

const judgeCleanup = (
  evidence: Evidence,
  { summary, startedAt }: Extract<ModuleRead, { readonly module: "groups" }>,
): Judgment => {
  const { proof, phase, hasText } = evidence;
  const { about } = evidence.subject;
  const found =
    summary.data !== null && "taskId" in about ? findTask(summary.data.groups, about) : null;
  if (found === null) return { phase, proof };
  const { task } = found;
  if (task.reason.code === "settled") return { phase: { status: "recorded" }, proof };
  if (task.reason.code === "cleanup_requested") {
    return {
      phase: phase.status === "refused_now" ? phase : { status: "cleaning_up" },
      proof: { ...proof, unrecorded: 0 },
    };
  }
  const isUnrecorded =
    isCleanupFree(task) && isAfterRun(proof, startedAt, CLEANUP_SETTLES_AFTER_MS);
  const next = { ...proof, unrecorded: isUnrecorded ? proof.unrecorded + 1 : 0 };
  return next.unrecorded >= PROOF_READS
    ? { phase: { status: "not_recorded", reason: "run_ended" }, proof: next }
    : { phase: withoutReply(phase, proof, hasText), proof: next };
};

/** What a read of the module proves. An incomplete one, or one from before the send, nothing. */
export const judgeRead = (evidence: Evidence, read: ModuleRead): Judgment => {
  const { subject, row, phase, proof } = evidence;
  const isAboutThis = (read.module === "groups") === (subject.kind === "settle");
  if (
    !isAboutThis ||
    !read.summary.complete ||
    read.startedAt < row.sentAt ||
    endOf(phase) !== null
  ) {
    return { phase, proof };
  }
  if (read.module === "groups") return judgeCleanup(evidence, read);
  return read.summary.data === null
    ? { phase, proof }
    : judgeHub(evidence, read.summary.data, read.startedAt);
};

/** What the conversation proves. A message that is not in its loaded part can still exist. */
export const judgeLookup = (evidence: Evidence, lookup: MessageLookup, now: number): Judgment => {
  const { subject, row, phase, proof } = evidence;
  if (endOf(phase) !== null) return { phase, proof };
  const run = lookup.status === "found" ? lookup.run : null;
  const next: Proof =
    lookup.status === "found"
      ? {
          ...proof,
          found: true,
          runEndedAt: run?.state === "ended" ? (run.endedAt ?? proof.runEndedAt ?? now) : null,
        }
      : proof;
  if (lookup.status === "found") {
    if (subject.kind === "new-request") return { phase: { status: "sent" }, proof: next };
    if (subject.kind === "show" && run?.state === "ended") {
      return { phase: { status: "show_ended" }, proof: next };
    }
    if (phase.status === "unknown" || phase.status === "refused_now") {
      return { phase: { status: "waiting", passedOn: false }, proof: next };
    }
  }
  const isRunning = run?.state === "queued" || run?.state === "active";
  if (phase.status === "slow" && isRunning) {
    return { phase: { status: "waiting", passedOn: false }, proof: next };
  }
  const isSlow =
    phase.status === "waiting" &&
    !phase.passedOn &&
    !isRunning &&
    now - row.sentAt >= SLOW_AFTER_MS;
  return { phase: isSlow ? { status: "slow" } : phase, proof: next };
};
