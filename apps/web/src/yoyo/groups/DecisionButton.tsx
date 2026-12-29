import { T } from "gt-react";

import type { ModuleActions } from "../modulePlace";
import { YoyoButton } from "../ui/YoyoButton";
import type { DecisionRow } from "./groupsView";

/** Leads to the only place where a decision is answered: its question in the hub, or the lead. */
export const openDecision = (
  { way, group }: DecisionRow,
  { go, openConversation }: Pick<ModuleActions, "go" | "openConversation">,
): (() => void) | null => {
  if (way.to === "hub") return () => go("hub", { item: way.version });
  const thread = group.link ?? group.leadThreadId;
  return thread === null ? null : () => openConversation({ thread });
};

export function DecisionButton(props: {
  readonly decision: DecisionRow;
  readonly actions: Pick<ModuleActions, "go" | "openConversation">;
}) {
  const { way } = props.decision;
  const open = openDecision(props.decision, props.actions);
  return open === null ? null : (
    <YoyoButton look="primary" onClick={open}>
      {way.to === "lead" ? (
        <T>Open conversation</T>
      ) : way.strict ? (
        <T>Go and confirm</T>
      ) : (
        <T>Go and answer</T>
      )}
    </YoyoButton>
  );
}
