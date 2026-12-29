import { T } from "gt-react";

import type { Delivery, Submission } from "../delivery/delivery";
import { YoyoButton } from "../ui/YoyoButton";
import { CheckAgain } from "./DeliveryWays";
import type { Submitting } from "./useSubmit";

/** The message has not ended, so another one would only wait behind it. */
const isUnderWay = ({ phase }: Delivery): boolean =>
  phase.status === "sending" ||
  phase.status === "waiting" ||
  phase.status === "slow" ||
  (phase.status === "unknown" && !phase.canEnterAgain);

/** Asks the hub to show an item or a request in its conversation, and checks an unclear message. */
export function AskToShow(props: {
  readonly target: Extract<Submission, { readonly kind: "show" }>["target"];
  readonly shown: Delivery | undefined;
  readonly showing: Submitting;
  readonly look: "ghost" | "text";
}) {
  const { target, shown, showing, look } = props;
  const isBlocked = shown !== undefined && isUnderWay(shown);
  return (
    <>
      {isBlocked && shown.phase.status === "unknown" ? (
        <CheckAgain delivery={shown} sending={showing} />
      ) : null}
      <YoyoButton
        look={look}
        disabled={showing.isBusy || isBlocked}
        onClick={() =>
          void showing.submit({ kind: "show", target, shownAttempt: shown?.attempt ?? 0 })
        }
      >
        <T>Ask the hub to show it</T>
      </YoyoButton>
    </>
  );
}
