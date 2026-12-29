import { msg, useMessages } from "gt-react";

import type { Delivery } from "../delivery/delivery";
import {
  NOT_OPEN,
  NOT_RECORDED_YET,
  NOT_SENT,
  NOTHING_SENT,
  QUESTION_CHANGED,
  UNCLEAR,
} from "../states/sendingCopy";

export const PASSED_ON = msg("The hub passed it on. Waiting for the project to accept it.");
const SENDING = msg("Sending…");
const WAITING = msg("Sent. Waiting for the hub to record it.");
const REQUEST_SENT = msg("Sent. The hub's conversation has the details.");
const MOVED = msg("The hub moved to another conversation before it recorded this answer.");
const CLOSED = msg("This question was closed elsewhere.");
const UNLISTED = msg("This request is no longer listed.");
const ANSWER_LOST = msg("The hub didn't record this answer. Its conversation says why.");
const CHOICE_LOST = msg("The hub didn't record this choice. Its conversation says why.");
const RETRY_UNLISTED = msg("This retry is no longer listed.");
const RETRY_SLOW = msg("The conversation hasn't started the models yet.");
const RETRY_LOST = msg("The conversation stopped without starting a model.");
const SHOW_ASKED = msg("The hub was asked to show it. Check its conversation.");

const EARLIER_TEXT = msg("This message was already sent, not the last one:");
/** The same while the text that T3 has can't be read. */
const EARLIER: Partial<Record<Delivery["kind"], string>> = {
  answer: msg("An answer was already sent. Its text is in the conversation."),
  continue: msg("A choice was already sent. Its text is in the conversation."),
  "new-request": msg("A request was already sent. Its text is in the conversation."),
};
const HAS_ARRIVED: ReadonlySet<Delivery["phase"]["status"]> = new Set(["waiting", "slow", "sent"]);

/** Nothing records these two, so a message that has arrived is all there is to say. */
const FOLLOWED: Partial<Record<Delivery["kind"], string>> = {
  show: SHOW_ASKED,
  "new-request": REQUEST_SENT,
};

/** A retry is about no hub. */
const RETRY: Partial<Record<Delivery["phase"]["status"], string>> = {
  waiting: msg("Sent. Waiting for the conversation to start the models."),
  slow: RETRY_SLOW,
  not_recorded: RETRY_LOST,
  no_longer_listed: RETRY_UNLISTED,
};

function textOf({ kind, phase }: Delivery): string | null {
  const ofRetry = kind === "retry" ? RETRY[phase.status] : undefined;
  if (ofRetry !== undefined) return ofRetry;
  switch (phase.status) {
    case "sending":
      return SENDING;
    case "not_sent":
      return NOT_SENT;
    case "refused_now":
      return NOTHING_SENT;
    case "unknown":
      return UNCLEAR;
    case "waiting":
      return (kind === "answer" || kind === "continue") && phase.passedOn
        ? PASSED_ON
        : (FOLLOWED[kind] ?? WAITING);
    case "cleaning_up":
      return WAITING;
    case "slow":
      return FOLLOWED[kind] ?? NOT_RECORDED_YET;
    case "recorded":
    // Only a retry has these two, and its own page says them.
    case "partly":
    case "closed":
      return null;
    case "not_recorded":
      if (phase.reason === "hub_moved") return MOVED;
      return kind === "continue" ? CHOICE_LOST : ANSWER_LOST;
    case "outdated":
      return phase.reason === "changed" ? QUESTION_CHANGED : CLOSED;
    case "sent":
      return REQUEST_SENT;
    case "show_ended":
      return SHOW_ASKED;
    case "no_longer_listed":
      return kind === "answer" ? NOT_OPEN : UNLISTED;
  }
}

/** What is known about a sent message. */
export function PhaseText({ delivery }: { readonly delivery: Delivery }) {
  const m = useMessages();
  const text = textOf(delivery);
  if (text === null) return null;
  const isEarlier =
    delivery.kind !== "retry" &&
    delivery.isEarlierText === true &&
    HAS_ARRIVED.has(delivery.phase.status);
  const earlier = delivery.text === null ? EARLIER[delivery.kind] : EARLIER_TEXT;
  return (
    <>
      {delivery.phase.status === "refused_now" ? <p>{delivery.phase.message}</p> : null}
      <p>{m(text)}</p>
      {!isEarlier || earlier === undefined ? null : <p>{m(earlier)}</p>}
      {!isEarlier || delivery.text === null ? null : <p data-yoyo="written">{delivery.text}</p>}
    </>
  );
}
