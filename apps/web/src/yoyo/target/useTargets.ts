import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";

import {
  useLocalRounds,
  useLocalThreads,
  useOpenRetryPlans,
  useSettledRetryPlans,
  useUnansweredRetryPlans,
  useYoyoFacts,
  type useYoyoSession,
  useYoyoWrites,
} from "../connection/runtime";
import { isUnreadable } from "../hub/hubView";
import { yoyoSearch } from "../modulePlaceSearch";
import { checkoutKey, shownPlace, targetProjects, type TargetChoice } from "./target";
import type { TargetContext } from "./targetContext";
import { useRemembered, windowMemory } from "./windowMemory";

type Session = ReturnType<typeof useYoyoSession>;
export type TargetActionsOfSession = Pick<
  Session["actions"],
  | "publishFacts"
  | "watchTargets"
  | "refreshTargets"
  | "write"
  | "lookAtWrite"
  | "prepareAdoption"
  | "planRetry"
  | "lookAtPlan"
  | "startRetry"
  | "loadUses"
  | "loadFiles"
>;

/** A project by its `checkoutKey`, because the choice outlives the bridge. */
const lastChoice = windowMemory<{ readonly threadId: string } | { readonly key: string } | null>(
  null,
);

/** Which project and conversation review, retry and models show, and what they can do there. */
export function useTargets(connection: {
  readonly state: Session["state"];
  readonly actions: TargetActionsOfSession;
}): {
  readonly targets: TargetContext;
  /** Gives the bridge the facts of the shown conversation again, if the module needs them. */
  readonly postFacts: () => void;
} {
  const search = useSearch({ from: "/_chat/yoyo" });
  const navigate = useNavigate();
  const { state, actions } = connection;
  const view = "view" in state ? state.view : null;
  const threads = useLocalThreads();
  const [remembered, remember] = useRemembered(lastChoice, "");
  // Without a choice the page keeps its conversation when another one gets a message.
  const [first, setFirst] = useState<string | null>(null);

  const projects = view === null ? [] : targetProjects(view.contexts, threads);
  const groups =
    view === null || view.groups === null || isUnreadable(view.groups.status)
      ? null
      : view.groups.data;
  const keyOf = (checkoutId: string) =>
    view === null ? checkoutId : checkoutKey(view.contexts, checkoutId);
  const chosen =
    remembered === null
      ? undefined
      : projects.find(({ checkoutId, conversations }) =>
          "threadId" in remembered
            ? conversations.some(({ threadId }) => threadId === remembered.threadId)
            : keyOf(checkoutId) === remembered.key,
        );
  const choice: TargetChoice | null =
    remembered === null || chosen === undefined
      ? null
      : "threadId" in remembered
        ? remembered
        : { checkoutId: chosen.checkoutId };
  const found = shownPlace({
    projects,
    groups,
    threadTitle: (threadId) =>
      threads.find((thread) => thread.threadId === threadId)?.title.trim() || null,
    wanted: { thread: search.thread ?? null, task: search.task ?? null },
    last: choice ?? (first === null ? null : { threadId: first }),
  });
  // Before T3 has listed its conversations, a missing one proves nothing.
  const shown = found !== null && threads.length === 0 ? { ...found, isGone: false } : found;
  const threadId = shown?.conversation?.threadId ?? null;
  if (threadId !== null && threadId !== first) setFirst(threadId);

  const checkoutId = shown?.project.checkoutId ?? null;
  const needsFacts = search.view === "retry" || search.view === "models";
  const { facts, post } = useYoyoFacts(
    connection,
    needsFacts && checkoutId !== null && threadId !== null ? { checkoutId, threadId } : null,
  );
  const targets: TargetContext = {
    projects,
    shown,
    facts,
    writes: useYoyoWrites(),
    openPlans: useOpenRetryPlans(),
    unansweredPlans: useUnansweredRetryPlans(),
    settledPlans: useSettledRetryPlans(),
    localRounds: useLocalRounds(search.view === "retry" ? threadId : null),
    targetActions: {
      write: actions.write,
      lookAtWrite: actions.lookAtWrite,
      prepareAdoption: actions.prepareAdoption,
      planRetry: actions.planRetry,
      lookAtPlan: actions.lookAtPlan,
      startRetry: actions.startRetry,
      loadUses: actions.loadUses,
      loadFiles: actions.loadFiles,
      choose: (next) => {
        remember(() => ("threadId" in next ? next : { key: keyOf(next.checkoutId) }));
        void navigate({
          to: "/yoyo",
          search: yoyoSearch(search.view, "threadId" in next ? { thread: next.threadId } : {}),
        });
      },
    },
  };
  return { targets, postFacts: post };
}
