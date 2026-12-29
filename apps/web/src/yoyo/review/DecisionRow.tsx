import type { AuditDecision } from "@t3tools/yoyo-link/audit";
import { msg, type Msg, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import type { ModuleActions } from "../modulePlace";
import { Chevron } from "../ui/Chevron";
import { useTimes } from "../ui/useTimes";
import { YoyoButton } from "../ui/YoyoButton";
import { chosenOption } from "./reviewView";

const RISKS: Record<AuditDecision["riskLevel"], string | Msg> = {
  low: msg({ context: "the risk of a decision" })`low`,
  medium: msg({ context: "the risk of a decision" })`medium`,
  high: msg({ context: "the risk of a decision" })`high`,
  unknown: msg({ context: "the risk of a decision" })`not stated`,
};

function Choice(props: { readonly decision: AuditDecision }) {
  const { availableOptions } = props.decision;
  const chosen = chosenOption(props.decision);
  if ("own" in chosen) {
    return (
      <p>
        <T>
          Chosen then: <Var>{chosen.own}</Var>
        </T>
      </p>
    );
  }
  return (
    <p>
      <T>Chosen then:</T>{" "}
      {availableOptions.map((option, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- two options can have the same text
        <span key={index} data-yoyo="option">
          {index === chosen.index ? <strong>{option}</strong> : option}
        </span>
      ))}
    </p>
  );
}

/** One decision with what else was possible, and the way to disagree. */
export function DecisionRow(props: {
  readonly decision: AuditDecision;
  readonly now: string;
  readonly openConversation: ModuleActions["openConversation"];
}) {
  const gt = useGT();
  const m = useMessages();
  const times = useTimes();
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const { decision } = props;
  const time = times.recent(decision.decidedAt, props.now);
  const risk = m(RISKS[decision.riskLevel]);
  const thread = decision.threadLink || decision.threadId;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(decision.correctionPrompt);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <details>
      <summary data-yoyo="row plain-row">
        <span data-yoyo="decision">
          <span>{decision.summary}</span>
          {decision.rationale === "" ? null : <small>{decision.rationale}</small>}
          {decision.riskLevel === "high" ? (
            <small data-yoyo="high-risk">
              <T>High risk</T>
            </small>
          ) : null}
        </span>
        <Chevron />
      </summary>
      <div data-yoyo="row-body flush">
        <Choice decision={decision} />
        <p>{time === "" ? gt`Risk ${{ risk }}` : gt`Decided at ${{ time }}, risk ${{ risk }}`}</p>
        <div data-yoyo="actions">
          <YoyoButton look="ghost" onClick={() => void copy()}>
            {copied === "yes" ? (
              <T>Copied. Paste it into the conversation.</T>
            ) : (
              <T>I disagree, copy a correction prompt</T>
            )}
          </YoyoButton>
          {thread === "" ? null : (
            <YoyoButton look="text" onClick={() => props.openConversation({ thread })}>
              <T>Open conversation</T>
            </YoyoButton>
          )}
        </div>
        {copied === "failed" ? (
          <>
            <p>
              <T>It couldn't be copied. Select the text below.</T>
            </p>
            <textarea
              readOnly
              rows={6}
              data-yoyo="copy-text"
              aria-label={gt`Correction prompt`}
              value={decision.correctionPrompt}
              onFocus={(event) => event.target.select()}
            />
          </>
        ) : null}
      </div>
    </details>
  );
}
