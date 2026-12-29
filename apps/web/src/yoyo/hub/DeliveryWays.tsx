import { T } from "gt-react";

import type { Delivery } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { YoyoButton } from "../ui/YoyoButton";
import type { Submitting } from "./useSubmit";

type Checking = Pick<Submitting, "isBusy" | "checkAgain">;

/** The way on while it is not known whether a message arrived. */
export function CheckAgain(props: { readonly delivery: Delivery; readonly sending: Checking }) {
  const { delivery, sending } = props;
  return (
    <YoyoButton
      look="ink"
      disabled={sending.isBusy}
      onClick={() => void sending.checkAgain(delivery.key)}
    >
      <T>Check again</T>
    </YoyoButton>
  );
}

/** What the user can do about a message whose record has not appeared. */
export function DeliveryWays(props: {
  readonly delivery: Delivery;
  readonly actions: Pick<ModuleActions, "openConversation" | "lookAgain">;
  readonly sending: Checking;
}) {
  const { delivery, actions, sending } = props;
  const { status } = delivery.phase;
  if (status === "sending" || status === "recorded" || status === "not_sent") return null;
  if (status === "refused_now") return null;
  return (
    <>
      {status === "unknown" ? <CheckAgain delivery={delivery} sending={sending} /> : null}
      {status === "slow" && delivery.kind !== "new-request" ? (
        <YoyoButton look="ink" onClick={() => actions.lookAgain(delivery.key)}>
          <T>Look again</T>
        </YoyoButton>
      ) : null}
      <YoyoButton
        look={status === "not_recorded" ? "primary" : "ghost"}
        onClick={() => actions.openConversation({ thread: delivery.threadId })}
      >
        <T>Open conversation</T>
      </YoyoButton>
    </>
  );
}
