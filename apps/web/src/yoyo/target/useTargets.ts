import {
  useLocalRounds,
  useOpenRetryPlans,
  type useYoyoSession,
  useYoyoWrites,
} from "../connection/runtime";
import type { TargetContext } from "./targetContext";

export type TargetConnection = Pick<
  ReturnType<typeof useYoyoSession>["actions"],
  | "watchTargets"
  | "refreshTargets"
  | "write"
  | "lookAtWrite"
  | "prepareAdoption"
  | "planRetry"
  | "startRetry"
  | "loadUses"
  | "loadFiles"
>;

/** Which project and conversation review, retry and models show, and what they can do there. */
export function useTargets(actions: TargetConnection): TargetContext {
  return {
    projects: [],
    shown: null,
    facts: "pending",
    writes: useYoyoWrites(),
    openPlans: useOpenRetryPlans(),
    localRounds: useLocalRounds(null),
    targetActions: { ...actions, choose: () => {} },
  };
}
