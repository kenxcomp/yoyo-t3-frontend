import { msg, T, useGT, useMessages } from "gt-react";

import { StateActions } from "../states/StatePage";
import { Details } from "../ui/Details";
import { StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { WriteOutcome } from "../writes/write";
import type { Writing } from "./useWrite";

const CHANGED = msg("Something changed just now. Nothing was saved. Look over it and try again.");
const NOT_NOW = msg("The local service is busy. Nothing was changed.");
const RELOAD = msg("The page was out of date. Nothing was changed.");
const UNPLACED = msg(
  "It isn't certain which folder this conversation works in now. Nothing was changed. Try again in a moment.",
);
export const NO_MODELS = msg("T3 Code has no models that can be used now.");
export const NO_ROUNDS = msg("T3 Code doesn't know the rounds of this conversation yet.");
const REFUSED = msg("This isn't possible. Nothing was changed.");
const FAILED = msg("It didn't work. This is what is saved now.");
const INTERRUPTED = msg("The service stopped in the middle, so this was not finished.");
const NO_RECORD = msg(
  "No record of this change was found. This is what is saved now. Try again if you need to.",
);
export const UNKNOWN = msg("It isn't clear whether this took effect.");
const CHECKING = msg("Checking the result…");
const PENDING = msg("Still working…");

/** `done`, `dispatcher`, `unconfirmed` and `open` are said by the page itself. */
function textOf(outcome: WriteOutcome, facts: string): string | null {
  switch (outcome.status) {
    case "changed":
      return CHANGED;
    case "not_now":
    case "busy":
      return NOT_NOW;
    case "reload":
      return RELOAD;
    case "facts":
      return facts;
    case "unplaced":
      return UNPLACED;
    case "refused":
      return REFUSED;
    case "failed":
      return outcome.reason === "interrupted" ? INTERRUPTED : FAILED;
    case "no_record":
      return NO_RECORD;
    case "done":
    case "dispatcher":
    case "unconfirmed":
    case "open":
    case "unknown":
      return null;
  }
}

/** Whether the module says by itself how its last click has ended. */
export const isSaid = (outcome: WriteOutcome | null): boolean =>
  outcome !== null &&
  (outcome.status === "unknown" ||
    outcome.status === "dispatcher" ||
    textOf(outcome, NO_MODELS) !== null);

/** How the last click has ended, or how far it is. */
export function WriteStatus(props: {
  readonly writing: Pick<Writing, "open" | "outcome" | "isBusy" | "lookAgain">;
  /** What is missing if T3 had no facts for the bridge. */
  readonly facts?: string;
  /** The owner's own words and names can have a model in them that must stay hidden. */
  readonly hidesReason?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { open, outcome, isBusy } = props.writing;
  if (open?.phase === "unknown" || (open === undefined && outcome?.status === "unknown")) {
    return (
      <StatusText>
        <p>{m(UNKNOWN)}</p>
        <StateActions>
          <YoyoButton
            look="ink"
            disabled={isBusy && open?.phase !== "unknown"}
            onClick={props.writing.lookAgain}
          >
            <T>Look again</T>
          </YoyoButton>
        </StateActions>
      </StatusText>
    );
  }
  if (open !== undefined) {
    return open.phase === "sending" ? null : (
      <StatusText>
        <p>{m(open.phase === "checking" ? CHECKING : PENDING)}</p>
      </StatusText>
    );
  }
  const text = outcome === null ? null : textOf(outcome, props.facts ?? NO_MODELS);
  if (outcome === null || text === null) return null;
  const reason = outcome.status === "refused" && props.hidesReason !== true ? outcome.reason : null;
  const leftovers =
    outcome.status === "failed" && props.hidesReason !== true ? outcome.leftovers : [];
  return (
    <StatusText>
      <p>{m(text)}</p>
      {reason ? (
        <Details summary={gt({ context: "opens the reason" })`Why`}>
          <p data-yoyo="written">{reason}</p>
        </Details>
      ) : null}
      {leftovers.length > 0 ? (
        <Details summary={gt`What was left`}>
          {leftovers.map((name) => (
            <p key={name} data-yoyo="written">
              {name}
            </p>
          ))}
        </Details>
      ) : null}
    </StatusText>
  );
}
