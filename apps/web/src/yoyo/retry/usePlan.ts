import { useEffect, useRef, useState } from "react";

import type { PlanOutcome, RetryPlan } from "./planRetry";
import type { RetryPageProps } from "./RetryModule";
import { EMPTY_FORM, useRetryForm, useStartResults } from "./retryMemory";

type Refusal = Extract<PlanOutcome, { readonly status: "blocked" | "working" | "not_recordable" }>;

/** One click makes one session, and then the page goes to it. */
export function usePlan(props: RetryPageProps) {
  const { data, view, conversation, retryWrites, targetActions, actions, shown } = props;
  const { writing } = retryWrites;
  const { threadId } = conversation;
  const [form, change] = useRetryForm(threadId);
  const keepStart = useStartResults();
  const [isRunning, setRunning] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const isHere = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a plan can end after the user has gone somewhere else, and then the page must not jump
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  const open = (sessionId: string) => {
    change(EMPTY_FORM);
    if (isHere.current) {
      actions.go("retry", { thread: threadId, part: `session:${sessionId}` });
    }
  };

  const plan = (wanted: Pick<RetryPlan, "start" | "candidates" | "blind" | "prompt">) => {
    const { instanceId } = view;
    const target = {
      module: "retry",
      checkoutId: shown.project.checkoutId,
      threadId,
    } as const;
    const known = data.sessions.map(({ sessionId }) => sessionId);
    void writing.run(async () => {
      setRunning(true);
      setRefusal(null);
      change({ awaited: null });
      const outcome = await targetActions
        .planRetry({ instanceId, target, folder: conversation.folder, seen: data, ...wanted })
        .catch(() => null);
      setRunning(false);
      if (outcome === null || outcome.status === "unknown") {
        change({ awaited: known });
        return;
      }
      switch (outcome.status) {
        case "planned": {
          const { sessionId, started } = outcome;
          if (started.status !== "sent" && started.status !== "already") {
            keepStart(sessionId, () => started);
          }
          open(sessionId);
          return;
        }
        case "blocked":
        case "working":
        case "not_recordable":
          setRefusal(outcome);
          return;
        default:
          writing.report(outcome);
      }
    });
  };

  const { awaited } = form;
  return {
    plan,
    isRunning,
    /** Why nothing was planned, if no other module can say it. */
    refusal,
    /** After a lost answer: the session that has appeared, or null. */
    found:
      awaited === null
        ? null
        : (data.sessions.find(({ sessionId }) => !awaited.includes(sessionId))?.sessionId ?? null),
    isAwaited: awaited !== null,
    open,
  };
}

export type Planning = ReturnType<typeof usePlan>;
