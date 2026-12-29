import type { SettlePreview } from "@t3tools/yoyo-link/groups";
import { msg } from "gt-react";

import {
  type CleanupLook,
  type CleanupTask,
  type Delivery,
  deliveryKey,
  type Refused,
  type SubmitResult,
} from "../delivery/delivery";
import { endOf } from "../delivery/rules";
import { NOT_SENT, NOTHING_SENT, UNCLEAR, whyNotSent } from "../states/sendingCopy";
import { notSettledText } from "./groupsCopy";
import type { TaskRow } from "./groupsView";

const NOT_SENT_AGAIN = msg("This changed, so nothing was sent again.");
const NO_PROOF = msg("The target branch doesn't contain this work.");

export const refusalText = ({ reason, detail }: Refused): string =>
  reason === "integration_unproven"
    ? NO_PROOF
    : notSettledText(reason === "owner_refused" ? detail : null);

/** What the page knows of one task before a message about it exists. */
export type LookState =
  | { readonly is: "looking"; readonly seen: ReadonlySet<string> }
  /** `problem` says why the last click has sent nothing for this task. */
  | {
      readonly is: "ready";
      readonly preview: SettlePreview;
      readonly problem: string | null;
      /** T3 has taken the message, and its delivery is about to appear. */
      readonly isAsked: boolean;
      /** The ended attempts that the user has already seen. */
      readonly seen: ReadonlySet<string>;
    }
  | { readonly is: "refused"; readonly refusal: Refused }
  | { readonly is: "unchecked" }
  /** The preview that differs from the confirmed one, or null if it must be asked for again. */
  | { readonly is: "changed"; readonly preview: SettlePreview | null };

export interface CleanupEntry {
  readonly key: string;
  readonly row: TaskRow;
  readonly state: LookState;
}

/** The state of a task with its message, as the page shows it. */
export type CleanupStage =
  | Exclude<LookState, { readonly is: "ready" }>
  | {
      readonly is: "ready";
      readonly preview: SettlePreview;
      /** Why the last message was not sent, or that this is not known. */
      readonly problem: ReadonlyArray<string>;
    }
  | {
      readonly is: "asked" | "cleaning" | "settled" | "lost" | "unclear" | "slow";
      readonly preview: SettlePreview;
      readonly delivery: Delivery | null;
    };

export const entryKey = ({ group, task }: TaskRow): string =>
  JSON.stringify([group.repositoryId, group.groupId, task.taskId]);

export const cleanupTask = ({ group, task }: TaskRow): CleanupTask => ({
  repositoryId: group.repositoryId,
  groupId: group.groupId,
  taskId: task.taskId,
  leadThreadId: group.leadThreadId,
});

/** Why "Check again" has sent nothing. Null if the message itself, or a general text, says it. */
export const whyNotCheckedAgain = (result: SubmitResult | null): string | null => {
  if (result?.status === "cleanup_changed") return NOT_SENT_AGAIN;
  if (result?.status !== "refused") return null;
  switch (result.reason) {
    case "state_changed":
    case "target_moved":
      return NOT_SENT_AGAIN;
    case "integration_unproven":
    case "owner_refused":
    case "refused":
      return refusalText(result);
    default:
      return null;
  }
};

export const taskKey = ({ repositoryId, groupId, taskId }: CleanupTask): string =>
  JSON.stringify([repositoryId, groupId, taskId]);

export const NONE_SEEN: ReadonlySet<string> = new Set();

export const readyWith = (preview: SettlePreview, seen = NONE_SEEN): LookState => ({
  is: "ready",
  preview,
  problem: null,
  isAsked: false,
  seen,
});

export const afterLook = (look: CleanupLook, seen: ReadonlySet<string>): LookState =>
  look.status === "ready"
    ? readyWith(look.preview, seen)
    : look.reason === "no_answer"
      ? { is: "unchecked" }
      : { is: "refused", refusal: look };

/** A difference or a refusal takes only this task out. Its other messages go on. */
export const afterStart = (state: LookState, result: SubmitResult): LookState => {
  if (state.is !== "ready") return state;
  switch (result.status) {
    case "sent":
    case "already":
      return { ...state, isAsked: true, problem: null };
    case "blocked":
      return { ...state, problem: whyNotSent(result) };
    case "cleanup_changed":
      return { is: "changed", preview: result.preview };
    case "answer_changed":
      return { is: "changed", preview: null };
    case "refused":
      if (result.reason === "state_changed" || result.reason === "target_moved") {
        return { is: "changed", preview: null };
      }
      return result.reason === "no_answer" || result.reason === "not_recordable"
        ? { ...state, problem: whyNotSent(result) }
        : { is: "refused", refusal: result };
  }
};

/** Names one attempt. The next one has another name. */
const attemptOf = ({ key, attempt }: Delivery): string => `${key} ${attempt}`;

/** The messages about this task, whatever its preview was. */
const deliveriesOf = (
  { row }: CleanupEntry,
  deliveries: ReadonlyMap<string, Delivery>,
): ReadonlyArray<Delivery> =>
  [...deliveries.values()].filter(
    ({ kind, about }) =>
      kind === "settle" &&
      "taskId" in about &&
      about.taskId === row.task.taskId &&
      about.groupId === row.group.groupId,
  );

export const attemptsOf = (
  entry: CleanupEntry,
  deliveries: ReadonlyMap<string, Delivery>,
): ReadonlySet<string> => new Set(deliveriesOf(entry, deliveries).map(attemptOf));

/** The message for exactly the preview that is on the page. */
export const ownDelivery = (
  { row, state }: CleanupEntry,
  deliveries: ReadonlyMap<string, Delivery>,
): Delivery | null =>
  state.is === "ready"
    ? (deliveries.get(deliveryKey.settle(cleanupTask(row), state.preview)) ?? null)
    : null;

const isOpen = ({ phase }: Delivery) => phase.status !== "refused_now" && endOf(phase) === null;

/**
 * The message that speaks for the task. The task takes one at a time, so an open one for an
 * earlier preview comes first: until it ends, no other cleanup starts.
 */
const currentDelivery = (
  entry: CleanupEntry,
  seen: ReadonlySet<string>,
  deliveries: ReadonlyMap<string, Delivery>,
): Delivery | null => {
  const all = deliveriesOf(entry, deliveries);
  return (
    all.find(isOpen) ??
    all.find(({ phase }) => phase.status === "recorded") ??
    ownDelivery(entry, deliveries) ??
    all.find(
      (delivery) => delivery.phase.status === "not_recorded" && !seen.has(attemptOf(delivery)),
    ) ??
    null
  );
};

export const stageOf = (
  entry: CleanupEntry,
  deliveries: ReadonlyMap<string, Delivery>,
): CleanupStage => {
  const { state } = entry;
  if (state.is !== "ready") return state;
  const { preview, problem, seen } = state;
  const delivery = currentDelivery(entry, seen, deliveries);
  const readyAfter = (...problems: ReadonlyArray<string>): CleanupStage => ({
    is: "ready",
    preview,
    problem: problem === null ? problems : [problem],
  });
  if (delivery === null) {
    return state.isAsked ? { is: "asked", preview, delivery: null } : readyAfter();
  }
  const { phase } = delivery;
  switch (phase.status) {
    case "not_sent":
      return readyAfter(NOT_SENT);
    case "refused_now":
      return readyAfter(phase.message, NOTHING_SENT);
    case "cleaning_up":
      return { is: "cleaning", preview, delivery };
    case "recorded":
      return { is: "settled", preview, delivery };
    case "unknown": {
      // Only the same cleanup can be entered again, and only for the lead that may have it.
      const isSame =
        delivery === ownDelivery(entry, deliveries) &&
        delivery.threadId === entry.row.group.leadThreadId;
      return phase.canEnterAgain && isSame
        ? readyAfter(UNCLEAR)
        : { is: "unclear", preview, delivery };
    }
    case "slow":
      return { is: "slow", preview, delivery };
    case "not_recorded":
      return seen.has(attemptOf(delivery)) ? readyAfter() : { is: "lost", preview, delivery };
    case "outdated":
      return seen.has(attemptOf(delivery)) ? readyAfter() : { is: "changed", preview: null };
    default:
      return { is: "asked", preview, delivery };
  }
};

export interface CleanupCounts {
  readonly folders: number;
  readonly simulators: number;
  readonly buildOutputs: number;
}

/** What the ready tasks would remove at most. A folder that is already gone does not count. */
export const countRemovals = (previews: ReadonlyArray<SettlePreview>): CleanupCounts => {
  const count = (removable: (preview: SettlePreview) => number) =>
    previews.reduce((sum, preview) => sum + removable(preview), 0);
  const isRemovable = (row: { readonly removable: boolean }) => row.removable;
  return {
    folders: count(
      ({ worktrees }) => worktrees.filter((row) => row.removable && row.class === "valid").length,
    ),
    simulators: count(({ simulators }) => simulators.filter(isRemovable).length),
    buildOutputs: count(({ buildOutputs }) => buildOutputs.filter(isRemovable).length),
  };
};

/** The bridge knows only the branch that a folder has checked out now. */
export const hasUnlistedBranches = ({ worktrees }: SettlePreview): boolean =>
  worktrees.some(({ removable, branch }) => removable && branch === null);

export const folderName = (path: string): string => path.split(/[\\/]/).findLast(Boolean) ?? path;
