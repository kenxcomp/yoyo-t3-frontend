import type { BridgeHub, HubItem } from "@t3tools/yoyo-link/hub";
import { msg, T, useMessages } from "gt-react";

import { deliveryKey } from "../delivery/delivery";
import type { ModuleContext } from "../modulePlace";
import { CHECKING, HUB_WORKING, QUESTION_CHANGED } from "../states/sendingCopy";
import { whatToSay } from "../states/whatToSay";
import { BusLine, type BusNode } from "../ui/BusLine";
import { DotGlyph } from "../ui/DotGlyph";
import { ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { AnswerForm } from "./AnswerForm";
import { AskToShow } from "./AskToShow";
import { DeliveryWays } from "./DeliveryWays";
import type { useHubMemory } from "./hubMemory";
import { splitSummary } from "./hubView";
import { ItemDetails } from "./ItemDetails";
import { PASSED_ON, PhaseText } from "./PhaseText";
import { StrictConfirm } from "./StrictConfirm";
import { useAnswer } from "./useAnswer";
import { useSubmit } from "./useSubmit";

const CHECK_AGAIN = msg("This question changed. Check it again before you confirm.");
/** A longer question gets the smaller title. */
const LONG_TITLE = 120;

const placeOf = (row: Pick<HubItem, "repository" | "project" | "groupId">) =>
  JSON.stringify([row.repository, row.project, row.groupId]);

export const busNodes = (hub: BridgeHub, asking: HubItem | null): ReadonlyArray<BusNode> => {
  const at = asking === null ? null : placeOf(asking);
  // Two lines of work of one project have one place, but each node needs its own ID.
  const seen = new Set<string>();
  return hub.bus.map((row) => {
    const place = placeOf(row);
    const id = seen.has(place) ? JSON.stringify([place, row.branch, row.stream]) : place;
    seen.add(place);
    return { id, kind: place === at || row.open > 0 ? "ask" : "idle", label: row.repository };
  });
};

/** One open question with its answer. */
export function OpenItem(
  props: Pick<ModuleContext, "deliveries" | "hubWorking" | "actions"> & {
    readonly hub: BridgeHub;
    readonly item: HubItem;
    readonly firstKey: string;
    /** Another question that asks for something now. */
    readonly next: HubItem | null;
    /** What happened to the question that was here before. */
    readonly notice: string | null;
    readonly memory: ReturnType<typeof useHubMemory>;
  },
) {
  const m = useMessages();
  const { item, deliveries, actions, next } = props;
  const answer = useAnswer(props);
  const showing = useSubmit(actions, "show");
  const { delivery, sending, strict, canAnswer, isChatOnly, isPassedOn } = answer;
  const { title, rest } = splitSummary((strict?.preview.item ?? item).summary);
  const shown = deliveries.get(deliveryKey.showItem(item));
  const isLost = delivery?.phase.status === "not_recorded" && !canAnswer && !isPassedOn;
  const isMoved =
    delivery?.phase.status === "not_recorded" && delivery.phase.reason === "hub_moved";
  const isUnlisted = canAnswer && delivery === null && !item.listed;
  const isFormAgain = canAnswer && delivery?.phase.status === "not_recorded";
  const { showsProblem, showsPhase } = whatToSay({
    phase: isPassedOn || isFormAgain ? undefined : delivery?.phase,
    canSend: canAnswer,
    hasProblem: sending.problem !== null || strict?.hasChanged === true,
  });
  const canAskToShow = isUnlisted || (isLost && !isMoved);
  const problem =
    (showsProblem ? sending.problem : null) ?? (canAskToShow ? showing.problem : null);

  const askToShow = (
    <AskToShow target={{ item }} shown={shown} showing={showing} look={isLost ? "ghost" : "text"} />
  );

  return (
    <>
      <div data-yoyo="frame-top">
        <BusLine nodes={busNodes(props.hub, item)} asking={placeOf(item)} />
        <div data-yoyo="enter">
          <div data-yoyo="meta">
            <DotGlyph kind="ask" />
            <span>{item.repository}</span>
            <span data-yoyo="number">{item.label}</span>
          </div>
          <ModuleTitle long={title.length > LONG_TITLE}>{title}</ModuleTitle>
          {rest === "" ? null : <p data-yoyo="lead written">{rest}</p>}
        </div>
      </div>
      <StatusText>
        {props.notice === null ? null : <p>{m(props.notice)}</p>}
        {strict?.hasChanged === true ? (
          <p>{m(CHECK_AGAIN)}</p>
        ) : problem !== null ? (
          <p>{m(problem.text)}</p>
        ) : answer.hasChanged ? (
          <p>{m(QUESTION_CHANGED)}</p>
        ) : null}
        {isPassedOn ? (
          <p>{m(PASSED_ON)}</p>
        ) : delivery !== null && showsPhase ? (
          <PhaseText delivery={delivery} />
        ) : problem === null && (sending.isBusy || showing.isBusy) ? (
          <p>{m(CHECKING)}</p>
        ) : null}
        {canAnswer && answer.isHubBusy && problem?.text !== HUB_WORKING ? (
          <p>{m(HUB_WORKING)}</p>
        ) : null}
        {shown !== undefined && (isLost || (canAnswer && delivery === null)) ? (
          <PhaseText delivery={shown} />
        ) : null}
      </StatusText>
      <div data-yoyo="frame-rest">
        {isChatOnly ? (
          <div data-yoyo="actions ways">
            <YoyoButton
              look="primary"
              onClick={() => actions.openConversation({ item: item.version })}
            >
              <T>Open conversation</T>
            </YoyoButton>
          </div>
        ) : canAnswer ? null : (
          <div data-yoyo="actions ways">
            {isMoved || isPassedOn || delivery === null ? null : (
              <DeliveryWays delivery={delivery} actions={actions} sending={sending} />
            )}
            {isPassedOn ? (
              <YoyoButton
                look="ghost"
                onClick={() => actions.openConversation({ item: item.version })}
              >
                <T>Open conversation</T>
              </YoyoButton>
            ) : null}
            {canAskToShow ? askToShow : null}
            {isLost ? (
              <YoyoButton look={isMoved ? "primary" : "ghost"} onClick={answer.answerAgain}>
                <T>Answer again</T>
              </YoyoButton>
            ) : null}
            {next === null ? null : (
              <YoyoButton
                look={isLost ? "ghost" : "ink"}
                onClick={() => actions.go("hub", { item: next.version })}
              >
                <T>Next question</T>
              </YoyoButton>
            )}
          </div>
        )}
        {canAnswer ? (
          <>
            <WaysToTheReason
              thread={problem?.conversation ?? (isAlreadySent(delivery) ? delivery.threadId : null)}
              open={actions.openConversation}
            />
            {strict === null ? (
              <AnswerForm
                item={item}
                text={answer.draft.text}
                option={answer.draft.option}
                isBusy={sending.isBusy}
                isBlocked={answer.isHubBusy}
                onChange={answer.change}
                onReply={() => void answer.reply()}
              />
            ) : (
              <StrictConfirm
                preview={strict.preview}
                isBusy={sending.isBusy}
                canConfirm={!sending.isBusy && !answer.isHubBusy}
                onBack={answer.goBack}
                onConfirm={() => void answer.confirm()}
              />
            )}
          </>
        ) : null}
        <ItemDetails
          item={item}
          isChatOnly={isChatOnly}
          openConversation={actions.openConversation}
        >
          {isUnlisted ? askToShow : null}
        </ItemDetails>
      </div>
    </>
  );
}

const isAlreadySent = (
  delivery: ReturnType<typeof useAnswer>["delivery"],
): delivery is NonNullable<typeof delivery> => delivery?.phase.status === "unknown";

function WaysToTheReason(props: {
  readonly thread: string | null;
  readonly open: ModuleContext["actions"]["openConversation"];
}) {
  const { thread } = props;
  return thread === null ? null : (
    <div data-yoyo="actions ways">
      <YoyoButton look="ghost" onClick={() => props.open({ thread })}>
        <T>Open conversation</T>
      </YoyoButton>
    </div>
  );
}
