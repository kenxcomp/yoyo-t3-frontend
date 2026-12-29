import { T } from "gt-react";
import { useState } from "react";

import type { TargetContext } from "../target/targetContext";
import { WriteStatus } from "../target/WriteStatus";
import { keepFocusInModule, StatusText } from "../ui/ModuleFrame";
import type { RetryWrites } from "./useRetryWrites";

interface OpenPlanProps extends Pick<TargetContext, "unansweredPlans" | "targetActions"> {
  readonly conversation: { readonly threadId: string };
  readonly retryWrites: Pick<RetryWrites, "isPlanOpen" | "writing">;
}

/** Why nothing can be planned or saved while the outcome of a stored plan is not known. */
export function OpenPlanStatus(props: OpenPlanProps) {
  const { threadId } = props.conversation;
  const { retryWrites: writes } = props;
  // The session answers the click later, and until then the page must not offer it again.
  const [looking, setLooking] = useState<string | null>(null);
  // The write of the plan itself says so while it is open here.
  if (!writes.isPlanOpen || writes.writing.open?.action === "session.plan") return null;
  return props.unansweredPlans.has(threadId) && looking !== threadId ? (
    <WriteStatus
      writing={{
        open: { action: "session.plan", phase: "unknown" },
        outcome: null,
        isBusy: false,
        lookAgain: () => {
          setLooking(threadId);
          keepFocusInModule();
          void props.targetActions
            .lookAtPlan(threadId)
            .catch(() => null)
            .then(() => setLooking(null));
        },
      }}
    />
  ) : (
    <StatusText>
      <p>
        <T>Checking the result…</T>
      </p>
    </StatusText>
  );
}
