import type { RetrySummary } from "../connection/model";
import type { TargetModuleProps } from "../target/targetContext";
import { useWrite } from "../target/useWrite";
import type { RetryWrite, WriteOutcome } from "../writes/write";

type Change = Extract<RetryWrite["change"], { readonly seen: unknown }>;
type WithoutSeen<Of> = Of extends unknown ? Omit<Of, "seen"> : never;

/** What the pages of a retry can change. Every function sends what is on the screen at the click. */
export function useRetryWrites(props: TargetModuleProps, read: RetrySummary | null) {
  const writing = useWrite("retry", props);
  const threadId = props.shown?.conversation?.threadId ?? "";
  const isPlanOpen = props.openPlans.has(threadId);
  const canWrite =
    read !== null && read.data !== null && writing.dispatcher === null && !writing.isBusy;
  return {
    writing,
    canWrite,
    /** The outcome of an earlier plan is not known, so another one can't start. */
    isPlanOpen,
    canPlan: canWrite && !isPlanOpen,
    /** Another conversation, or this one, is changing the code of this folder. */
    change: (change: WithoutSeen<Change>, after?: (outcome: WriteOutcome) => void) => {
      if (read === null || read.data === null) return;
      const { target, data } = read;
      const { instanceId } = props.view;
      writing.write(
        { module: "retry", instanceId, target, change: { ...change, seen: data } },
        after,
      );
    },
  };
}

export type RetryWrites = ReturnType<typeof useRetryWrites>;
