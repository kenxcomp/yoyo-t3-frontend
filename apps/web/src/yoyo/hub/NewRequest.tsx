import { T, useGT, useMessages } from "gt-react";

import { randomUUID } from "../../lib/utils";
import { type Delivery, deliveryKey } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { CHECKING } from "../states/sendingCopy";
import { whatToSay } from "../states/whatToSay";
import { GlassSlab } from "../ui/GlassSlab";
import { keepFocusInModule, StatusText } from "../ui/ModuleFrame";
import { canSendText, TextField } from "../ui/TextField";
import { YoyoButton } from "../ui/YoyoButton";
import { DeliveryWays } from "./DeliveryWays";
import type { useHubMemory } from "./hubMemory";
import { PhaseText } from "./PhaseText";
import { useSubmit } from "./useSubmit";

/** It is not known yet whether T3 has it. */
const isUnclear = ({ phase }: Delivery): boolean =>
  phase.status === "sending" || phase.status === "unknown";

/** It is not known yet whether T3 has it, or which text it has. */
const isOpenEnded = (delivery: Delivery): boolean =>
  isUnclear(delivery) || (delivery.isEarlierText === true && delivery.text === null);

/** An earlier request that is still open, otherwise the last one of this window. */
const earlierRequest = (requests: ReadonlyArray<Delivery>): Delivery | undefined =>
  requests.findLast(isUnclear) ??
  requests.findLast(isOpenEnded) ??
  requests.findLast(({ text }) => text !== null);

/** The request whose attempt the form enters again. T3 can then tell that it is not a second one. */
const requestToEnterAgain = (delivery: Delivery | undefined): string | null =>
  delivery?.phase.status === "unknown" &&
  delivery.phase.canEnterAgain &&
  "newRequest" in delivery.about
    ? delivery.about.newRequest
    : null;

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
  const sending = useSubmit(actions, "new-request");
  const own = request.id === null ? undefined : deliveries.get(deliveryKey.newRequest(request.id));
  const requests = [...deliveries.values()].filter(({ kind }) => kind === "new-request");
  const delivery = own ?? earlierRequest(requests);
  const status = delivery?.phase.status;
  // The user has begun another request, so the form no longer belongs to the earlier one.
  const isSeparate = request.id !== null && own === undefined;
  const enteredAgain = isSeparate ? null : requestToEnterAgain(delivery);
  const isOwnSent = own?.phase.status === "sent";
  // T3 has this request, but not with the text of the form. Only the user can make it another one.
  const isLeftOver =
    isOwnSent && request.text !== "" && (!request.isSent || own.isEarlierText === true);
  const text = isOwnSent && !isLeftOver ? "" : request.text;
  const canType =
    delivery === undefined ||
    isSeparate ||
    status === "sent" ||
    status === "not_sent" ||
    status === "refused_now" ||
    enteredAgain !== null;
  // The next request has begun, so the state of the last one steps back.
  const isShown = delivery !== undefined && (status !== "sent" || text === "" || isLeftOver);
  // The form is offered, so the page also names every other request that may not have arrived.
  const others = canType ? requests.filter((other) => other !== delivery && isUnclear(other)) : [];

  const { showsProblem, showsPhase } = whatToSay({
    phase: isShown ? delivery.phase : undefined,
    canSend: (text !== "" && !isLeftOver) || others.length > 0,
    hasProblem: sending.problem !== null,
  });
  const problem = showsProblem ? sending.problem : null;

  // The text belongs to one request from the first letter on. If that one arrives in the meantime,
  // the text can't become a second one without the user.
  const idOfText = (isOwnSent && !isLeftOver ? null : request.id) ?? enteredAgain;
  const type = (value: string) =>
    changeMemory((memory) => ({
      ...memory,
      request: { id: idOfText ?? randomUUID(), text: value, isSent: false },
    }));
  const startAnother = () => {
    sending.setProblem(null);
    changeMemory((memory) => ({
      ...memory,
      // What was sent may have arrived already. Every other text is still to be sent.
      request: { id: randomUUID(), text: request.isSent && !canType ? "" : text, isSent: false },
    }));
    keepFocusInModule();
  };
  const send = async () => {
    if (!canSendText(text) || isLeftOver) return;
    // A refused message keeps its ID, so that T3 can tell the attempts of one request apart.
    const id = idOfText ?? randomUUID();
    await sending.run(async () => {
      changeMemory((memory) => ({ ...memory, request: { id, text, isSent: true } }));
      const result = await actions.submit({
        kind: "new-request",
        id,
        text: text.trim(),
        shownAttempt: deliveries.get(deliveryKey.newRequest(id))?.attempt ?? 0,
      });
      if (result.status !== "sent") {
        changeMemory((memory) =>
          memory.request.id === id
            ? { ...memory, request: { ...memory.request, isSent: false } }
            : memory,
        );
      }
      return result;
    });
    keepFocusInModule();
  };

  return (
    <>
      <StatusText>
        {problem === null ? null : <p>{m(problem.text)}</p>}
        {isShown && showsPhase ? (
          <PhaseText delivery={isLeftOver ? { ...delivery, isEarlierText: true } : delivery} />
        ) : sending.isBusy && problem === null ? (
          <p>{m(CHECKING)}</p>
        ) : null}
      </StatusText>
      <div data-yoyo="frame-rest">
        {isShown ? (
          <div data-yoyo="actions ways">
            <DeliveryWays delivery={delivery} actions={actions} sending={sending} />
            {!isSeparate && (status === "unknown" || isLeftOver) ? (
              <YoyoButton look="ghost" disabled={sending.isBusy} onClick={startAnother}>
                <T>Start another request</T>
              </YoyoButton>
            ) : null}
          </div>
        ) : null}
        {others.map((other) => (
          <div key={other.key} data-yoyo="request-state">
            <PhaseText delivery={other} />
            {other.text === null ? null : <p data-yoyo="written">{other.text}</p>}
            <div data-yoyo="actions">
              <DeliveryWays delivery={other} actions={actions} sending={sending} />
            </div>
          </div>
        ))}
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
                disabled={
                  sending.isBusy || isLeftOver || (text.trim() !== "" && !canSendText(text))
                }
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
