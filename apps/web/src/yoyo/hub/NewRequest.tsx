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

/** The request of this page. After a reload only one with an open outcome still matters. */
const currentRequest = (
  deliveries: ReadonlyMap<string, Delivery>,
  id: string | null,
): Delivery | undefined =>
  (id === null ? undefined : deliveries.get(deliveryKey.newRequest(id))) ??
  [...deliveries.values()].findLast(
    ({ kind, text, phase }) =>
      kind === "new-request" && (text !== null || phase.status === "unknown"),
  );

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
  const delivery = currentRequest(deliveries, request.id);
  const own = request.id === null ? undefined : deliveries.get(deliveryKey.newRequest(request.id));
  const status = delivery?.phase.status;
  // The same request after a reload, so T3 must be able to tell that it is not a second one.
  const enteredAgain =
    delivery !== undefined &&
    "newRequest" in delivery.about &&
    delivery.phase.status === "unknown" &&
    delivery.phase.canEnterAgain
      ? delivery.about.newRequest
      : null;
  const isOwnSent = own?.phase.status === "sent";
  const text = isOwnSent ? "" : request.text;
  const canType =
    delivery === undefined ||
    status === "sent" ||
    status === "not_sent" ||
    status === "refused_now" ||
    enteredAgain !== null;
  // The next request has begun, so the state of the last one steps back.
  const isShown = delivery !== undefined && !(status === "sent" && text !== "");

  const type = (value: string) =>
    changeMemory((memory) => ({
      ...memory,
      request: { id: isOwnSent ? null : request.id, text: value },
    }));
  const send = async () => {
    if (sending.isBusy || !canSendText(text)) return;
    // A refused message keeps its ID, so that T3 can tell the attempts of one request apart.
    const id = enteredAgain ?? (isOwnSent ? null : request.id) ?? randomUUID();
    changeMemory((memory) => ({ ...memory, request: { id, text } }));
    await sending.submit({
      kind: "new-request",
      id,
      text: text.trim(),
      shownAttempt: deliveries.get(deliveryKey.newRequest(id))?.attempt ?? 0,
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
