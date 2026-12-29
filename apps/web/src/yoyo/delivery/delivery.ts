import type { SettlePreview } from "@t3tools/yoyo-link/groups";
import type { HubAnswer, HubContinuation, HubItem, HubRequest } from "@t3tools/yoyo-link/hub";

import type { ClosedGate } from "./threads";

/** A finished task as the page shows it. */
export interface CleanupTask {
  readonly repositoryId: string;
  readonly groupId: string;
  readonly taskId: string;
  readonly leadThreadId: string | null;
}

/** What the user has seen before the second click on a strict item. */
export interface StrictPreview {
  readonly confirmationId: string;
  readonly item: HubItem;
  readonly answer: HubAnswer;
  /** The exact message. */
  readonly text: string;
}

type ShowTarget = { readonly item: HubItem } | { readonly request: HubRequest };

export type Submission = (
  | {
      readonly kind: "answer";
      readonly item: HubItem;
      readonly answer: HubAnswer;
      /** Null for a normal item. A strict one is never sent without it. */
      readonly confirmed: StrictPreview | null;
    }
  | { readonly kind: "show"; readonly target: ShowTarget }
  | {
      readonly kind: "continue";
      readonly request: HubRequest;
      readonly params: HubContinuation;
    }
  | {
      readonly kind: "new-request";
      /** A random UUID of this one submission. */
      readonly id: string;
      readonly text: string;
    }
  | {
      readonly kind: "settle";
      readonly task: CleanupTask;
      /** The preview that the user has confirmed. */
      readonly preview: SettlePreview;
    }
  | {
      readonly kind: "retry";
      readonly threadId: string;
      readonly sessionId: string;
      /** The text of the bridge, or `retryInstruction` after a reload. */
      readonly text: string;
      /** The digest of the folder that the candidates were planned for. */
      readonly folder: string;
    }
) & {
  /** The attempt that the page showed at the click, 0 for none. Another one sends nothing. */
  readonly shownAttempt: number;
};

/** The logical keys, without the environment. They say what the message is about. */
export const deliveryKey = {
  answer: (item: Pick<HubItem, "version" | "createdAt">) =>
    JSON.stringify(["answer", item.version, item.createdAt]),
  showItem: (item: Pick<HubItem, "version" | "createdAt">) =>
    JSON.stringify(["show-item", item.version, item.createdAt]),
  showRequest: (request: Pick<HubRequest, "version">) =>
    JSON.stringify(["show-request", request.version]),
  continue: (request: Pick<HubRequest, "version">) => JSON.stringify(["continue", request.version]),
  newRequest: (id: string) => JSON.stringify(["new-request", id]),
  settle: (
    task: Pick<CleanupTask, "groupId" | "taskId">,
    preview: Pick<SettlePreview, "headSha" | "digest">,
  ) => JSON.stringify(["settle", task.groupId, task.taskId, preview.headSha, preview.digest]),
  retry: (session: { readonly threadId: string; readonly sessionId: string }) =>
    JSON.stringify(["retry", session.threadId, session.sessionId]),
};

export const submissionKey = (submission: Submission): string => {
  switch (submission.kind) {
    case "answer":
      return deliveryKey.answer(submission.item);
    case "show":
      return "item" in submission.target
        ? deliveryKey.showItem(submission.target.item)
        : deliveryKey.showRequest(submission.target.request);
    case "continue":
      return deliveryKey.continue(submission.request);
    case "new-request":
      return deliveryKey.newRequest(submission.id);
    case "settle":
      return deliveryKey.settle(submission.task, submission.preview);
    case "retry":
      return deliveryKey.retry(submission);
  }
};

export type DeliveryAbout =
  | { readonly item: string }
  | { readonly request: string }
  | { readonly newRequest: string }
  | { readonly groupId: string; readonly taskId: string }
  | { readonly retrySession: string };

/** The states of plan section 2.4. */
export type DeliveryPhase =
  | { readonly status: "sending" }
  /** T3 has stored a refusal. A new click is the next attempt. */
  | { readonly status: "not_sent" }
  /** A refusal that T3 does not store. A new click is the same attempt. */
  | { readonly status: "refused_now"; readonly message: string }
  | {
      readonly status: "unknown";
      /** True if the text is gone after a reload. The same attempt can then be entered again. */
      readonly canEnterAgain: boolean;
    }
  | { readonly status: "waiting"; /** The hub has a `pendingReply`. */ readonly passedOn: boolean }
  | { readonly status: "slow" }
  | { readonly status: "recorded" }
  | { readonly status: "not_recorded"; readonly reason: "run_ended" | "hub_moved" }
  | { readonly status: "outdated"; readonly reason: "changed" | "closed" }
  /** A new request that T3 accepted. Nothing says which request the hub made of it. */
  | { readonly status: "sent" }
  /** The run that shows an item has ended. It is not known whether it was shown. */
  | { readonly status: "show_ended" }
  | { readonly status: "cleaning_up" }
  /** A retry: its run has ended, and only some of the models were started. */
  | { readonly status: "partly" }
  /** A retry that ended before anyone could say what became of the message. */
  | { readonly status: "closed" }
  /** The item, the request or the session left its lists without a record. */
  | { readonly status: "no_longer_listed" };

export interface Delivery {
  readonly key: string;
  readonly kind: Submission["kind"];
  readonly about: DeliveryAbout;
  readonly attempt: number;
  readonly threadId: string;
  /** Null if only the conversation has it. */
  readonly text: string | null;
  /** T3 has, or may have, another text for this attempt than this window has sent. */
  readonly isEarlierText?: boolean;
  /** What a request asked for when this choice was sent. */
  readonly continuation?: HubRequest["continuation"];
  readonly phase: DeliveryPhase;
}

export type SubmitRefusal =
  /** The bridge names a newer version, or none. */
  | "state_changed"
  | "chat_only"
  /** The hub or the lead moved between the instruction and the send. */
  | "target_moved"
  /** Nothing proves in which folder the conversation works now. */
  | "unplaced"
  | "integration_unproven"
  | "owner_refused"
  /** Busy, disconnected or unreadable. */
  | "no_answer"
  /** The attempt could not be written down, so nothing may be sent. */
  | "not_recordable"
  | "refused";

export interface Refused {
  readonly status: "refused";
  readonly reason: SubmitRefusal;
  /** The owner's own code, for example `task_unfinished`. */
  readonly detail: string | null;
  /** A T3 link or thread ID that leads to the conversation. */
  readonly conversation: string | null;
}

/** Only `sent` has asked T3 to take a message. Its delivery has the rest. */
export type SubmitResult =
  | { readonly status: "sent" }
  /** Another attempt is the current one, and the page shows it now. */
  | { readonly status: "already" }
  | { readonly status: "blocked"; readonly gate: ClosedGate }
  /** A strict item: what would be sent differs from what the user has confirmed. */
  | { readonly status: "answer_changed"; readonly preview: StrictPreview }
  /** A cleanup: what would be removed differs from what the user has confirmed. */
  | { readonly status: "cleanup_changed"; readonly preview: SettlePreview }
  | Refused;

export type PrepareResult =
  | { readonly status: "prepared"; readonly preview: StrictPreview }
  | Extract<SubmitResult, { readonly status: "blocked" }>
  | Refused;

export type CleanupLook =
  | { readonly status: "ready"; readonly preview: SettlePreview }
  /** `no_answer` only means that it was not checked. */
  | Refused;

type SendFailure = Extract<
  DeliveryPhase,
  { readonly status: "not_sent" | "refused_now" | "unknown" }
>;

const STORED_REFUSAL = "OrchestratorCommandPreviouslyRejectedError";
/** T3 refuses these before it stores a receipt, so the same command can still be accepted. */
const PASSING_REFUSALS: ReadonlySet<string> = new Set([
  "OrchestratorThreadAboveModeLimitError",
  "OrchestratorRuntimeModeAboveCeilingError",
  "OrchestratorSteerBlockedByQuestionError",
]);

const textOf = (value: unknown, field: string): string | null => {
  if (typeof value !== "object" || value === null) return null;
  const text: unknown = Reflect.get(value, field);
  return typeof text === "string" && text !== "" ? text : null;
};

/**
 * What an error of `startTurn` proves. The class of the server's error survives the WebSocket
 * only as a name on its `cause`. Every other error can hide a message that T3 has accepted.
 */
export const sendFailure = (error: unknown): SendFailure => {
  const cause: unknown =
    typeof error === "object" && error !== null ? Reflect.get(error, "cause") : null;
  const names = [textOf(cause, "_tag"), textOf(cause, "name")];
  if (names.includes(STORED_REFUSAL)) return { status: "not_sent" };
  if (names.some((name) => name !== null && PASSING_REFUSALS.has(name))) {
    const message = textOf(cause, "message") ?? textOf(error, "message") ?? "";
    return { status: "refused_now", message };
  }
  return { status: "unknown", canEnterAgain: false };
};
