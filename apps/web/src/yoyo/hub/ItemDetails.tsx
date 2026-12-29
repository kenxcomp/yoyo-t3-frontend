import type { HubItem } from "@t3tools/yoyo-link/hub";
import { msg, T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import type { ModuleActions } from "../modulePlace";
import { Details } from "../ui/Details";
import { isWebLink, threadLinkIn, withoutLinks } from "../ui/links";
import { YoyoButton } from "../ui/YoyoButton";

const HANDLED_THERE = msg("This is handled in its conversation.");
const REASONS: Partial<Record<string, string>> = {
  human_blocker: msg("Only you can do this step, in its conversation."),
  unclear: msg("The project is blocked and gives no choices."),
};

/** Why a question is asked, and where it comes from. */
export function ItemDetails(props: {
  readonly item: HubItem;
  readonly isChatOnly: boolean;
  readonly openConversation: ModuleActions["openConversation"];
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  const { item, openConversation } = props;
  const { link, recommendation } = item;
  const reason = props.isChatOnly
    ? (REASONS[item.interaction.reason ?? ""] ?? HANDLED_THERE)
    : null;
  return (
    <Details
      summary={recommendation === null ? <T>Why you are asked</T> : <T>Why this recommendation</T>}
    >
      {reason === null ? null : <p>{m(reason)}</p>}
      {recommendation === null ? null : <p data-yoyo="written">{recommendation}</p>}
      {reason === null && recommendation === null ? (
        <p>
          <T>The project gave no reason.</T>
        </p>
      ) : null}
      {item.links.map((address) => (
        <p key={address}>
          <ItemLink address={address} openConversation={openConversation} />
        </p>
      ))}
      <div data-yoyo="actions">
        {link === null ? null : (
          <YoyoButton look="text" onClick={() => openConversation({ thread: link })}>
            <T>Open original conversation</T>
          </YoyoButton>
        )}
        {props.children}
      </div>
    </Details>
  );
}

/** Only web pages and T3 conversations open. Every other address stays text. */
function ItemLink(props: {
  readonly address: string;
  readonly openConversation: ModuleActions["openConversation"];
}) {
  const { address } = props;
  if (threadLinkIn(address) !== null) {
    return (
      <button
        type="button"
        data-yoyo="link"
        onClick={() => props.openConversation({ thread: address })}
      >
        {withoutLinks(address) || address}
      </button>
    );
  }
  return isWebLink(address) ? (
    <a href={address} target="_blank" rel="noreferrer" data-yoyo="link">
      {address}
    </a>
  ) : (
    <span data-yoyo="written">{address}</span>
  );
}
