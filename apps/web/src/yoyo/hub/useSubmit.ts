import { useState } from "react";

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
): Problem => ({
  text: whyNotSent(result),
  conversation: result.status === "refused" ? result.conversation : null,
});

/** One message at a time from one place of the page, and why the last click has sent nothing. */
export function useSubmit(actions: Pick<ModuleActions, "submit" | "checkAgain">) {
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  /** Runs one request of the page. A second one in that time does nothing. */
  const run = async <A extends PrepareResult | SubmitResult>(
    ask: () => Promise<A>,
  ): Promise<A | null> => {
    if (isBusy) return null;
    setBusy(true);
    setProblem(null);
    const result = await ask().catch(() => null);
    setBusy(false);
    if (result === null) setProblem(problemOf(NO_ANSWER));
    else if (result.status === "blocked" || result.status === "refused") {
      setProblem(problemOf(result));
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
