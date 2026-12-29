import type { DeliveryPhase } from "../delivery/delivery";

/**
 * Which of two facts about one message the page says: why the last click has sent nothing, and how
 * far the message is. The reason belongs to what was clicked, so it goes away with the offer. It
 * never hides a message that has arrived or may have arrived.
 */
export const whatToSay = (given: {
  readonly phase: DeliveryPhase | undefined;
  /** The page offers to send something now. */
  readonly canSend: boolean;
  readonly hasProblem: boolean;
}): { readonly showsProblem: boolean; readonly showsPhase: boolean } => {
  const status = given.phase?.status;
  const showsProblem = given.hasProblem && (given.canSend || status === "unknown");
  const isNothingSent = status === "not_sent" || status === "refused_now";
  return { showsProblem, showsPhase: status !== undefined && !(showsProblem && isNothingSent) };
};
