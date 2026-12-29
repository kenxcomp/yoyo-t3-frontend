import type { HubContinuation, HubRequest } from "@t3tools/yoyo-link/hub";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { type Delivery, deliveryKey } from "../delivery/delivery";
import { hasNextStep, isChoiceForIdleHub, isTakenChoice } from "../delivery/subject";
import type { ModuleActions } from "../modulePlace";
import { CHECKING, HUB_WORKING } from "../states/sendingCopy";
import { whatToSay } from "../states/whatToSay";
import { DotGlyph } from "../ui/DotGlyph";
import { withoutLinks } from "../ui/links";
import { ListRow } from "../ui/ListRow";
import { Section } from "../ui/Section";
import { YoyoButton } from "../ui/YoyoButton";
import { AskToShow } from "./AskToShow";
import { DeliveryWays } from "./DeliveryWays";
import { labelOf } from "./hubView";
import { PhaseText } from "./PhaseText";
import { useSubmit } from "./useSubmit";

/** The requests that the hub still works on, each with the choice that it waits for. */
export function OpenRequests(props: {
  readonly requests: ReadonlyArray<HubRequest>;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly hubWorking: boolean;
  readonly actions: ModuleActions;
}) {
  const { requests, deliveries, hubWorking, actions } = props;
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
          hubWorking={hubWorking}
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
  const sending = useSubmit(actions, "continue");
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
  readonly hubWorking: boolean;
  readonly actions: ModuleActions;
}) {
  const m = useMessages();
  const { request, deliveries, actions } = props;
  const { continuation } = request;
  const sending = useSubmit(actions, "continue");
  const showing = useSubmit(actions, "show");
  const [again, setAgain] = useState<number | null>(null);
  const delivery = deliveries.get(deliveryKey.continue(request));
  const shown = deliveries.get(deliveryKey.showRequest(request));
  const status = delivery?.phase.status;
  const isTaken = status === "recorded" && isTakenChoice(delivery ?? {}, request);
  const canGoOn = hasNextStep(request) && !isTaken;
  const isLost = status === "not_recorded" && again !== delivery?.attempt && canGoOn;
  const canChoose =
    delivery === undefined ||
    status === "not_sent" ||
    status === "refused_now" ||
    status === "recorded" ||
    (delivery.phase.status === "unknown" && delivery.phase.canEnterAgain) ||
    (status === "not_recorded" && !isLost);
  const isHubBusy = props.hubWorking && canChoose && canGoOn && isChoiceForIdleHub(request);
  // Without a next step on this page, a choice that did not arrive no longer matters.
  const isOver =
    (status === "not_recorded" && !isLost) ||
    (!canGoOn && (status === "not_sent" || status === "refused_now"));
  const stated = isOver ? undefined : delivery;
  const { showsProblem, showsPhase } = whatToSay({
    phase: stated?.phase,
    canSend: canChoose && canGoOn,
    hasProblem: sending.problem !== null,
  });
  const problem = (showsProblem ? sending.problem : null) ?? (isLost ? showing.problem : null);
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
        {problem === null ? null : <p>{m(problem.text)}</p>}
        {stated !== undefined && showsPhase ? (
          <PhaseText delivery={stated} />
        ) : problem === null && (sending.isBusy || showing.isBusy) ? (
          <p>{m(CHECKING)}</p>
        ) : null}
        {isHubBusy && problem?.text !== HUB_WORKING ? <p>{m(HUB_WORKING)}</p> : null}
        {isLost && shown !== undefined ? <PhaseText delivery={shown} /> : null}
      </div>
      {stated !== undefined ? (
        <div data-yoyo="actions">
          <DeliveryWays delivery={stated} actions={actions} sending={sending} />
          {isLost ? (
            <>
              <AskToShow target={{ request }} shown={shown} showing={showing} look="ghost" />
              <YoyoButton look="ghost" onClick={() => setAgain(stated.attempt)}>
                <T>Choose again</T>
              </YoyoButton>
            </>
          ) : null}
        </div>
      ) : null}
      {canChoose ? (
        <Continuation
          request={request}
          canGoOn={canGoOn}
          isBusy={sending.isBusy || isHubBusy}
          choose={choose}
          open={() => actions.openConversation({ request: request.version })}
        />
      ) : null}
    </RequestFrame>
  );
}

/** Exactly the ways on that the hub takes for a request. */
function Continuation(props: {
  readonly request: HubRequest;
  /** False if the hub asks for nothing that can be said here. */
  readonly canGoOn: boolean;
  readonly isBusy: boolean;
  readonly choose: (params: HubContinuation) => void;
  readonly open: () => void;
}) {
  const { request, isBusy, choose } = props;
  switch (props.canGoOn ? request.continuation : null) {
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
