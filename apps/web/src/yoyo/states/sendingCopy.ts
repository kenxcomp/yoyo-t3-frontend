import { msg } from "gt-react";

import type { Submission, SubmitRefusal, SubmitResult } from "../delivery/delivery";
import type { ClosedGate } from "../delivery/threads";

export const HUB_WORKING = msg("The hub is working. You can confirm as soon as it is free.");
export const CHECKING = msg("Checking…");
export const NOTHING_SENT = msg("Nothing was sent.");
export const NOT_SENT = msg("T3 Code refused the message. Nothing was sent.");
export const UNCLEAR = msg("It isn't clear whether the message arrived.");
export const NOT_RECORDED_YET = msg("Not recorded yet.");

const GATES: Record<ClosedGate, string> = {
  offline: msg("T3 Code can't send right now. Nothing was sent."),
  thread_unavailable: msg("This conversation can't receive messages. Nothing was sent."),
  waiting_for_user: msg(
    "This conversation is waiting for you. Answer there first. Nothing was sent.",
  ),
  queue_held: msg("Stopped messages are waiting in this conversation. Nothing was sent."),
  thread_busy: msg("This conversation is busy. Try again in a moment. Nothing was sent."),
  hub_working: HUB_WORKING,
};

export const QUESTION_CHANGED = msg("This question changed. Your answer wasn't used.");
export const NOT_OPEN = msg("This question is no longer open.");
const REFUSED_BY_HUB = msg("The hub can't take this answer. Nothing was sent.");

const NO_ANSWER = msg("The local service did not answer. Nothing was sent.");
const REFUSALS: Partial<Record<SubmitRefusal, string>> = {
  state_changed: QUESTION_CHANGED,
  target_moved: QUESTION_CHANGED,
  no_answer: NO_ANSWER,
  not_recordable: msg("This Mac couldn't note the answer, so nothing was sent."),
};

const HUB_CHANGED = msg("The hub changed. Nothing was sent. Try again.");
/** For what answers no question. */
const OTHER_REFUSALS: Partial<Record<SubmitRefusal, string>> = {
  state_changed: HUB_CHANGED,
  target_moved: HUB_CHANGED,
  no_answer: NO_ANSWER,
  not_recordable: msg("This Mac couldn't note the message, so nothing was sent."),
};

export const RETRY_CHANGED = msg("This retry has changed. Nothing was sent.");
export const RETRY_MOVED = msg("This conversation works in another folder now.");
const RETRY_UNPLACED = msg(
  "It isn't certain which folder this conversation works in now. Nothing was sent. Try again in a moment.",
);
const RETRY_REFUSALS: Partial<Record<SubmitRefusal, string>> = {
  ...OTHER_REFUSALS,
  state_changed: RETRY_CHANGED,
  target_moved: RETRY_MOVED,
  unplaced: RETRY_UNPLACED,
};

/** Why a click has sent nothing. */
export const whyNotSent = (
  result: Extract<SubmitResult, { readonly status: "blocked" | "refused" }>,
  kind: Submission["kind"],
): string => {
  if (result.status === "blocked") return GATES[result.gate];
  if (kind === "retry") return RETRY_REFUSALS[result.reason] ?? NOTHING_SENT;
  return kind === "answer" || kind === "continue"
    ? (REFUSALS[result.reason] ?? REFUSED_BY_HUB)
    : (OTHER_REFUSALS[result.reason] ?? NOTHING_SENT);
};
