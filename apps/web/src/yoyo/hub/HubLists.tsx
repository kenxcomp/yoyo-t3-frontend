import type { BridgeHub, HubGroupDecision, HubItem } from "@t3tools/yoyo-link/hub";
import { msg, type Msg, Plural, T, useGT, useMessages, Var } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { formatShortTimestamp } from "../../timestampFormat";
import type { Delivery } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { DotGlyph } from "../ui/DotGlyph";
import { DetailsRow, ListRow } from "../ui/ListRow";
import { Section } from "../ui/Section";
import { YoyoButton } from "../ui/YoyoButton";
import { answerProgress, splitSummary } from "./hubView";

/** The other open questions, and the way to a new request. */
export function NextItems(props: {
  readonly items: ReadonlyArray<HubItem>;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly go: ModuleActions["go"];
}) {
  const gt = useGT();
  const { items, go } = props;
  const newRequest = (
    <YoyoButton look="text" onClick={() => go("hub", { request: true })}>
      <T>New request</T>
    </YoyoButton>
  );
  if (items.length === 0) return <Section>{newRequest}</Section>;
  const stateOf = (item: HubItem) => {
    switch (answerProgress(item, props.deliveries)) {
      case "sending":
        return gt`Sending…`;
      case "unclear":
        return gt`Not clear if it arrived`;
      case "sent":
        return gt`Answer sent`;
      case "recorded":
        return gt`Answered`;
    }
    if (item.interaction.mode !== "answer") return gt`In its conversation`;
    if (item.strict) return gt`Needs a second confirmation`;
    return item.options.length > 0 ? gt`Waiting for your choice` : gt`Waiting for your answer`;
  };
  return (
    <Section caption={gt`Next: ${{ count: items.length }}`} action={newRequest}>
      {items.map((item) => (
        <ListRow
          key={item.version}
          mark={<DotGlyph kind="ask" tone="soft" />}
          text={splitSummary(item.summary).title}
          note={item.repository}
          state={stateOf(item)}
          quiet
          onClick={() => go("hub", { item: item.version })}
        />
      ))}
    </Section>
  );
}

/** Lines about lists that are not whole, and answers that need nothing from the user. */
export function HubNotes(props: {
  readonly hub: BridgeHub;
  readonly isPartial: boolean;
  readonly isComplete: boolean;
}) {
  const claimed = props.hub.claimed.length;
  return (
    <>
      {claimed === 0 ? null : (
        <Section>
          <ListRow
            mark={<DotGlyph kind="idle" />}
            text={
              <T>
                <Plural n={claimed} one={<>1 answer is being carried out</>}>
                  <Var>{claimed}</Var> answers are being carried out
                </Plural>
              </T>
            }
            quiet
          />
        </Section>
      )}
      {props.isPartial || !props.isComplete ? (
        <div data-yoyo="section notes">
          {props.isPartial ? (
            <p>
              <T>Some projects couldn't be read.</T>
            </p>
          ) : null}
          {props.isComplete ? null : (
            <p>
              <T>This list is incomplete.</T>
            </p>
          )}
        </div>
      ) : null}
    </>
  );
}

const DISMISSED = msg("Dismissed");
const ELSEWHERE = msg("Closed elsewhere");
const REPLACED = msg("Replaced by a newer one");
const NOT_CARRIED_OUT = msg("Not carried out");
const ENDINGS: Partial<Record<string, string | Msg>> = {
  applied: msg({ context: "Yoyo page: an answer or a request took effect" })`Done`,
  resolved: ELSEWHERE,
  already_answered: ELSEWHERE,
  decision_closed: ELSEWHERE,
  group_closed: ELSEWHERE,
  dismissed: DISMISSED,
  superseded: REPLACED,
  stale_epoch: REPLACED,
  stale_version: REPLACED,
  failed: NOT_CARRIED_OUT,
};

/** What the hub has finished since midnight. */
export function TodayList({ hub }: { readonly hub: BridgeHub }) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { today, info, historyComplete } = hub;
  if (today.length === 0 && info.length === 0 && historyComplete) return null;
  const count = today.length;
  return (
    <Section>
      {count === 0 && historyComplete ? null : (
        <DetailsRow
          mark={<DotGlyph kind="done" tone="soft" />}
          text={gt`Handled today: ${{ count }}`}
          quiet
        >
          {today.map(({ kind, label, reason, endedAt, summary }) => (
            <p key={`${kind} ${label} ${endedAt}`} data-yoyo="ended">
              <span>
                {formatShortTimestamp(new Date(endedAt * 1000).toISOString(), timestampFormat)}
              </span>
              <b>{splitSummary(summary).title}</b>
              {reason === null ? null : <span>{m(ENDINGS[reason] ?? reason)}</span>}
            </p>
          ))}
          {historyComplete ? null : (
            <p>
              <T>Earlier entries are no longer kept.</T>
            </p>
          )}
        </DetailsRow>
      )}
      {info.map((item) => (
        <ListRow
          key={item.version}
          mark={<DotGlyph kind="off" />}
          text={splitSummary(item.summary).title}
          note={item.repository}
          quiet
        />
      ))}
    </Section>
  );
}

/** Open decisions of the projects while no hub collects them. Only their conversations take an answer. */
export function WaitingInConversations(props: {
  readonly decisions: ReadonlyArray<HubGroupDecision>;
  readonly openConversation: ModuleActions["openConversation"];
}) {
  if (props.decisions.length === 0) return null;
  return (
    <Section caption={<T>Waiting in conversations</T>}>
      {props.decisions.map((decision) => {
        const { repository, groupId, taskId, decisionId, options, recommendation, link } = decision;
        return (
          <div key={`${repository} ${groupId} ${decisionId}`} data-yoyo="waiting">
            <DetailsRow
              mark={<DotGlyph kind="ask" tone="soft" />}
              text={taskId ?? groupId}
              note={repository}
            >
              {options.length === 0 ? null : (
                <ul>
                  {options.map((option) => (
                    <li key={option}>{option}</li>
                  ))}
                </ul>
              )}
              {recommendation === null ? null : (
                <p data-yoyo="written">
                  <small>
                    <T>Recommended</T>
                  </small>{" "}
                  <span>{recommendation}</span>
                </p>
              )}
              {options.length === 0 && recommendation === null ? (
                <p>
                  <T>The project gave no reason.</T>
                </p>
              ) : null}
            </DetailsRow>
            {link === null ? null : (
              <YoyoButton look="ghost" onClick={() => props.openConversation({ thread: link })}>
                <T>Open conversation</T>
              </YoyoButton>
            )}
          </div>
        );
      })}
    </Section>
  );
}
