import { T, useGT, useMessages } from "gt-react";

import { randomUUID } from "../../lib/utils";
import { type Delivery, deliveryKey } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { CHECKING } from "../states/sendingCopy";
import { GlassSlab } from "../ui/GlassSlab";
import { keepFocusInModule, StatusText } from "../ui/ModuleFrame";
import { canSendText, TextField } from "../ui/TextField";
import { YoyoButton } from "../ui/YoyoButton";
import { DeliveryWays } from "./DeliveryWays";
import type { useHubMemory } from "./hubMemory";
import { PhaseText } from "./PhaseText";
import { useSubmit } from "./useSubmit";

/** An earlier request whose outcome is open, otherwise the last one of this window. */
const earlierRequest = (deliveries: ReadonlyMap<string, Delivery>): Delivery | undefined => {
  const requests = [...deliveries.values()].filter(({ kind }) => kind === "new-request");
  return (
    requests.findLast(({ phase }) => phase.status === "unknown") ??
    requests.findLast(({ text }) => text !== null)
  );
};

/** The request whose attempt the form enters again. T3 can then tell that it is not a second one. */
const requestToEnterAgain = (delivery: Delivery | undefined): string | null =>
  delivery?.phase.status === "unknown" &&
  delivery.phase.canEnterAgain &&
  "newRequest" in delivery.about
    ? delivery.about.newRequest
    : null;

/** It is not known yet whether T3 has it, or which text it has. */
const isOpenEnded = ({ phase }: Delivery): boolean =>
  phase.status === "unknown" || phase.status === "waiting" || phase.status === "slow";

/** The field for a new request, or the state of the one that was sent. One runs at a time. */
export function NewRequest(props: {
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly memory: ReturnType<typeof useHubMemory>;
  readonly actions: ModuleActions;
}) {
  const gt = useGT();
  const m = useMessages();
  const { deliveries, actions } = props;
  const [{ request }, changeMemory] = props.memory;
  const sending = useSubmit(actions);
  const own = request.id === null ? undefined : deliveries.get(deliveryKey.newRequest(request.id));
  const delivery = own ?? earlierRequest(deliveries);
  const status = delivery?.phase.status;
  // The user has begun another request, so the form no longer belongs to the earlier one.
  const isSeparate = request.id !== null && own === undefined;
  const enteredAgain = isSeparate ? null : requestToEnterAgain(delivery);
  const isOwnSent = own?.phase.status === "sent";
  const hasOtherText = own?.isEarlierText === true;
  const text = isOwnSent && !hasOtherText ? "" : request.text;
  const canType =
    delivery === undefined ||
    isSeparate ||
    status === "sent" ||
    status === "not_sent" ||
    status === "refused_now" ||
    enteredAgain !== null;
  // The next request has begun, so the state of the last one steps back.
  const isShown =
    delivery !== undefined &&
    (status !== "sent" || text === "" || (delivery === own && hasOtherText));

  const type = (value: string) =>
    changeMemory((memory) => ({
      ...memory,
      request: { id: isOwnSent ? randomUUID() : request.id, text: value },
    }));
  const startAnother = () => {
    sending.setProblem(null);
    changeMemory((memory) => ({
      ...memory,
      // Text in an open form is new. Without the form it is what may have arrived already.
      request: { id: randomUUID(), text: canType ? text : "" },
    }));
    keepFocusInModule();
  };
  const send = async () => {
    if (!canSendText(text)) return;
    // Only the click that sends may name the request of the form. Another one gives it a new ID.
    await sending.run(() => {
      // A refused message keeps its ID, so that T3 can tell the attempts of one request apart.
      const id = enteredAgain ?? (isOwnSent ? null : request.id) ?? randomUUID();
      changeMemory((memory) => ({ ...memory, request: { id, text } }));
      return actions.submit({
        kind: "new-request",
        id,
        text: text.trim(),
        shownAttempt: deliveries.get(deliveryKey.newRequest(id))?.attempt ?? 0,
      });
    });
    keepFocusInModule();
  };

  return (
    <>
      <StatusText>
        {sending.problem !== null ? (
          <p>{m(sending.problem.text)}</p>
        ) : isShown ? (
          <PhaseText delivery={delivery} />
        ) : sending.isBusy ? (
          <p>{m(CHECKING)}</p>
        ) : null}
      </StatusText>
      <div data-yoyo="frame-rest">
        {isShown ? (
          <div data-yoyo="actions ways">
            <DeliveryWays delivery={delivery} actions={actions} sending={sending} />
            {!isSeparate && isOpenEnded(delivery) ? (
              <YoyoButton look="ghost" disabled={sending.isBusy} onClick={startAnother}>
                <T>Start another request</T>
              </YoyoButton>
            ) : null}
          </div>
        ) : null}
        {canType ? (
          <GlassSlab>
            <TextField
              label={gt`New request`}
              placeholder={gt`For example: let checkout-web combine discount codes`}
              value={text}
              onChange={type}
              onSend={() => void send()}
            >
              <YoyoButton
                look="primary"
                disabled={sending.isBusy || (text.trim() !== "" && !canSendText(text))}
                aria-busy={sending.isBusy}
                onClick={(event) => {
                  if (text.trim() !== "") return void send();
                  event.currentTarget.parentElement?.querySelector("textarea")?.focus();
                }}
              >
                <T context="Yoyo page: button that sends a new request">Send</T>
              </YoyoButton>
            </TextField>
          </GlassSlab>
        ) : null}
      </div>
    </>
  );
}
