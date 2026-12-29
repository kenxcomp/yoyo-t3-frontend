import { useState } from "react";

import { deliveryKey } from "../delivery/delivery";
import { RETRY_CHANGED, RETRY_MOVED, whyNotSent } from "../states/sendingCopy";
import type { StartResult } from "./planRetry";
import type { SessionPageProps } from "./RetryModule";
import { useStartResult } from "./retryMemory";

const NO_ANSWER = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
} as const;

const problemOf = (result: StartResult | null): string | null => {
  switch (result?.status) {
    case "moved":
      return RETRY_MOVED;
    case "changed":
      return RETRY_CHANGED;
    case "blocked":
    case "refused":
      return whyNotSent(result, "retry");
    default:
      return null;
  }
};

/** The message that starts the models of a session, and what became of it. */
export function useStart(props: SessionPageProps) {
  const { session, conversation, deliveries, actions, targetActions, view, shown } = props;
  const { sessionId } = session;
  const { threadId } = conversation;
  const delivery = deliveries.get(deliveryKey.retry({ threadId, sessionId })) ?? null;
  const [result, keep] = useStartResult(sessionId);
  const [isBusy, setBusy] = useState(false);
  const phase = delivery?.phase ?? null;
  const status = phase?.status ?? null;
  /** The look found no message and no text, so the same attempt can be sent again. */
  const canEnterAgain = phase?.status === "unknown" && phase.canEnterAgain;

  const run = (ask: () => Promise<StartResult>) => {
    if (isBusy) return;
    setBusy(true);
    keep(() => null);
    void ask()
      .catch(() => null)
      .then((next) => {
        keep(() => next ?? NO_ANSWER);
        setBusy(false);
      });
  };

  return {
    delivery,
    isBusy,
    /** Why the last click has sent nothing. */
    problem: problemOf(result),
    /** Nothing is on its way, so the next attempt can begin. */
    canStart:
      !isBusy &&
      (status === null ||
        canEnterAgain ||
        status === "not_sent" ||
        status === "refused_now" ||
        status === "not_recorded" ||
        status === "partly"),
    canEnterAgain,
    /** The message is on its way, or the conversation has it and begins. */
    isStarting: status === "sending" || status === "waiting" || status === "slow",
    /** The conversation can still begin with the models of this message. */
    isUnderWay:
      status === "sending" ||
      status === "waiting" ||
      status === "slow" ||
      (status === "unknown" && !canEnterAgain) ||
      status === "partly",
    start: () =>
      run(() =>
        targetActions.startRetry({
          instanceId: view.instanceId,
          target: { module: "retry", checkoutId: shown.project.checkoutId, threadId },
          folder: conversation.folder,
          sessionId,
          shownAttempt: delivery?.attempt ?? 0,
        }),
      ),
    checkAgain: () => {
      if (delivery !== null) run(() => actions.checkAgain(delivery.key));
    },
    lookAgain: () => {
      if (delivery !== null) actions.lookAgain(delivery.key);
    },
  };
}

export type Starting = ReturnType<typeof useStart>;
