import type { HubContinuation, HubRequest } from "@t3tools/yoyo-link/hub";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { type Delivery, deliveryKey } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { CHECKING } from "../states/sendingCopy";
import { DotGlyph } from "../ui/DotGlyph";
import { withoutLinks } from "../ui/links";
import { ListRow } from "../ui/ListRow";
import { Section } from "../ui/Section";
import { YoyoButton } from "../ui/YoyoButton";
import { DeliveryWays } from "./DeliveryWays";
import { labelOf } from "./hubView";
import { PhaseText } from "./PhaseText";
import { useSubmit } from "./useSubmit";

/** The requests that the hub still works on, each with the choice that it waits for. */
export function OpenRequests(props: {
  readonly requests: ReadonlyArray<HubRequest>;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly actions: ModuleActions;
}) {
  const { requests, deliveries, actions } = props;
  const listed = new Set(requests.map(({ version }) => version));
  const gone = [...deliveries.values()].filter(
    ({ kind, about, phase }) =>
      kind === "continue" &&
      phase.status === "no_longer_listed" &&
      "request" in about &&
      !listed.has(about.request),
  );
  if (requests.length === 0 && gone.length === 0) return null;
  return (
    <Section caption={<T>Open requests</T>}>
      {requests.map((request) => (
        <OpenRequest
          key={request.version}
          request={request}
          deliveries={deliveries}
          actions={actions}
        />
      ))}
      {gone.map((delivery) => (
        <GoneRequest key={delivery.key} delivery={delivery} actions={actions} />
      ))}
    </Section>
  );
}

function GoneRequest(props: { readonly delivery: Delivery; readonly actions: ModuleActions }) {
  const { delivery, actions } = props;
  const sending = useSubmit(actions);
  const label = "request" in delivery.about ? labelOf(delivery.about.request) : "";
  return (
    <RequestFrame name={label} glyph="idle">
      <div data-yoyo="request-state">
        <PhaseText delivery={delivery} />
      </div>
      <div data-yoyo="actions">
        <DeliveryWays delivery={delivery} actions={actions} sending={sending} />
      </div>
    </RequestFrame>
  );
}

function RequestFrame(props: {
  readonly name: string;
  readonly glyph: "ask" | "idle";
  readonly children: ReactNode;
}) {
  return (
    <div role="group" aria-label={props.name}>
      <ListRow mark={<DotGlyph kind={props.glyph} tone="soft" />} text={props.name} />
      <div data-yoyo="row-body">{props.children}</div>
    </div>
  );
}

function OpenRequest(props: {
  readonly request: HubRequest;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly actions: ModuleActions;
}) {
  const m = useMessages();
  const { request, deliveries, actions } = props;
  const { continuation } = request;
  const sending = useSubmit(actions);
  const showing = useSubmit(actions);
  const [again, setAgain] = useState<number | null>(null);
  const delivery = deliveries.get(deliveryKey.continue(request));
  const shown = deliveries.get(deliveryKey.showRequest(request));
  const status = delivery?.phase.status;
  const isLost = status === "not_recorded" && again !== delivery?.attempt;
  const canChoose =
    delivery === undefined ||
    status === "not_sent" ||
    status === "refused_now" ||
    (delivery.phase.status === "unknown" && delivery.phase.canEnterAgain) ||
    (status === "not_recorded" && !isLost);
  const problem = sending.problem ?? showing.problem;
  const choose = (params: HubContinuation) =>
    void sending.submit({
      kind: "continue",
      request,
      params,
      shownAttempt: delivery?.attempt ?? 0,
    });
  return (
    <RequestFrame
      name={withoutLinks(request.line ?? request.label)}
      glyph={continuation === null ? "idle" : "ask"}
    >
      {request.prompt === null ? null : <p data-yoyo="written">{withoutLinks(request.prompt)}</p>}
      <div aria-live="polite" data-yoyo="request-state">
        {problem !== null ? (
          <p>{m(problem.text)}</p>
        ) : delivery !== undefined && (isLost || status !== "not_recorded") ? (
          <PhaseText delivery={delivery} />
        ) : sending.isBusy || showing.isBusy ? (
          <p>{m(CHECKING)}</p>
        ) : null}
        {isLost && shown !== undefined ? <PhaseText delivery={shown} /> : null}
      </div>
      {delivery !== undefined && (isLost || status !== "not_recorded") ? (
        <div data-yoyo="actions">
          <DeliveryWays delivery={delivery} actions={actions} sending={sending} />
          {isLost ? (
            <>
              <YoyoButton
                look="ghost"
                disabled={showing.isBusy || isUnderWay(shown)}
                onClick={() =>
                  void showing.submit({
                    kind: "show",
                    target: { request },
                    shownAttempt: shown?.attempt ?? 0,
                  })
                }
              >
                <T>Ask the hub to show it</T>
              </YoyoButton>
              <YoyoButton look="ghost" onClick={() => setAgain(delivery.attempt)}>
                <T>Choose again</T>
              </YoyoButton>
            </>
          ) : null}
        </div>
      ) : null}
      {canChoose ? (
        <Continuation
          request={request}
          isBusy={sending.isBusy}
          choose={choose}
          open={() => actions.openConversation({ request: request.version })}
        />
      ) : null}
    </RequestFrame>
  );
}

/** The message that shows something has not ended, so another one would only wait behind it. */
export const isUnderWay = (delivery: Delivery | undefined): boolean =>
  delivery !== undefined &&
  (delivery.phase.status === "sending" ||
    delivery.phase.status === "waiting" ||
    delivery.phase.status === "slow" ||
    (delivery.phase.status === "unknown" && !delivery.phase.canEnterAgain));

/** Exactly the ways on that the hub takes for a request. */
function Continuation(props: {
  readonly request: HubRequest;
  readonly isBusy: boolean;
  readonly choose: (params: HubContinuation) => void;
  readonly open: () => void;
}) {
  const { request, isBusy, choose } = props;
  switch (request.continuation) {
    case "choose":
      return (
        <>
          <div data-yoyo="actions">
            {request.offers.map((offer, index) => (
              <YoyoButton
                key={offer}
                look="ghost"
                disabled={isBusy}
                onClick={() => choose({ choose: index + 1 })}
              >
                {withoutLinks(offer)}
              </YoyoButton>
            ))}
          </div>
          {request.outcome === "ambiguous" ? null : (
            <BranchChoice isBusy={isBusy} choose={choose} />
          )}
        </>
      );
    case "branch":
      return <BranchChoice hasLine isBusy={isBusy} choose={choose} />;
    case "resume":
      return (
        <div data-yoyo="actions">
          <YoyoButton look="ghost" disabled={isBusy} onClick={() => choose({})}>
            <T context="Yoyo page: button that lets the hub go on with a request">Continue</T>
          </YoyoButton>
        </div>
      );
    default:
      return (
        <div data-yoyo="actions">
          <YoyoButton look="ghost" onClick={props.open}>
            <T>Open conversation</T>
          </YoyoButton>
        </div>
      );
  }
}

function BranchChoice(props: {
  /** Asks for the line of work too. */
  readonly hasLine?: boolean;
  readonly isBusy: boolean;
  readonly choose: (params: HubContinuation) => void;
}) {
  const gt = useGT();
  const [branch, setBranch] = useState("");
  const [line, setLine] = useState("");
  const hasLine = props.hasLine === true;
  return (
    <form
      data-yoyo="branch"
      onSubmit={(event) => {
        event.preventDefault();
        if (branch.trim() === "" || props.isBusy) return;
        props.choose({
          branch: branch.trim(),
          ...(line.trim() === "" ? {} : { stream: line.trim() }),
        });
      }}
    >
      <label>
        <span>{hasLine ? gt`Branch` : gt`Another branch`}</span>
        <input value={branch} onChange={(event) => setBranch(event.target.value)} />
      </label>
      {hasLine ? (
        <label>
          <span>{gt`Line of work (optional)`}</span>
          <input value={line} onChange={(event) => setLine(event.target.value)} />
        </label>
      ) : null}
      <YoyoButton look="ghost" type="submit" disabled={props.isBusy || branch.trim() === ""}>
        <T>Use this branch</T>
      </YoyoButton>
    </form>
  );
}
