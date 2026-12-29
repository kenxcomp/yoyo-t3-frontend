import { RULE_SCOPES, type RuleScope } from "@t3tools/yoyo-link/audit";
import { msg, useGT, useMessages } from "gt-react";

import { Segmented } from "../ui/RadioGroup";

const RANGES: Record<RuleScope, string> = {
  project: msg("This project only"),
  global: msg("All projects"),
};

export const rangeName = (scope: RuleScope | "unknown"): string | null =>
  scope === "unknown" ? null : RANGES[scope];

/** Where a rule applies. One choice is one write, and it shows only what the bridge says. */
export function RuleRange(props: {
  readonly scope: RuleScope;
  readonly isDisabled: boolean;
  readonly onMove: (to: RuleScope) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Segmented
      label={gt({ context: "where a rule applies" })`Range`}
      options={RULE_SCOPES.map((value) => ({ value, content: m(RANGES[value]) }))}
      chosen={props.scope}
      isDisabled={props.isDisabled}
      onChoose={props.onMove}
    />
  );
}
