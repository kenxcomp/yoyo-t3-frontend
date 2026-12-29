import { useRef, useState } from "react";

import type { PrepareResult, Refused, Submission, SubmitResult } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { whyNotSent } from "../states/sendingCopy";

interface Problem {
  readonly text: string;
  readonly conversation: string | null;
}

const NO_ANSWER: Refused = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
};

const problemOf = (
  result: Refused | Extract<SubmitResult, { readonly status: "blocked" }>,
  kind: Submission["kind"],
): Problem => ({
  text: whyNotSent(result, kind),
  conversation: result.status === "refused" ? result.conversation : null,
});

/** One message at a time from one place of the page, and why the last click has sent nothing. */
export function useSubmit(
  actions: Pick<ModuleActions, "submit" | "checkAgain">,
  kind: Submission["kind"],
) {
  const [isBusy, setBusy] = useState(false);
  // Two events can come before the page is drawn again, and a new request has no key in common.
  const isRunning = useRef(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  /** Runs one request of the page. A second one in that time does nothing. */
  const run = async <A extends PrepareResult | SubmitResult>(
    ask: () => Promise<A>,
  ): Promise<A | null> => {
    if (isRunning.current) return null;
    isRunning.current = true;
    setBusy(true);
    setProblem(null);
    const result = await ask().catch(() => null);
    isRunning.current = false;
    setBusy(false);
    if (result === null) setProblem(problemOf(NO_ANSWER, kind));
    else if (result.status === "blocked" || result.status === "refused") {
      setProblem(problemOf(result, kind));
    }
    return result;
  };

  return {
    isBusy,
    problem,
    setProblem,
    run,
    submit: (submission: Submission) => run(() => actions.submit(submission)),
    checkAgain: (key: string) => run(() => actions.checkAgain(key)),
  };
}

export type Submitting = ReturnType<typeof useSubmit>;
