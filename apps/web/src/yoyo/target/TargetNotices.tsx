import { T } from "gt-react";
import { useEffect } from "react";

import { StateActions, StatePage } from "../states/StatePage";
import { keepFocusInModule, StatusText } from "../ui/ModuleFrame";
import { threadLinkIn } from "../ui/links";
import { YoyoButton } from "../ui/YoyoButton";
import type { ShownPlace } from "./target";
import type { TargetActions } from "./targetContext";

/** T3 has no project that the bridge knows. */
export function NoProject() {
  return (
    <StatePage line="quiet" title={<T>No project yet</T>}>
      <p data-yoyo="lead">
        <T>Open a project in T3 Code first.</T>
      </p>
    </StatePage>
  );
}

/** Hands the focus to the title that comes after a page without one. */
export function FocusAfterLoading() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the focus belongs to the document, and the title exists only after this page has gone
  useEffect(() => keepFocusInModule, []);
  return null;
}

/** What the user must know about the shown conversation. */
export function TargetNotices(props: {
  readonly shown: ShownPlace;
  /** The conversation is a Dispatcher. `link` leads to its main conversation, if it is known. */
  readonly dispatcher?: { readonly link: string | null } | null;
  /** Something on the page needs a conversation. */
  readonly needsConversation?: boolean;
  readonly choose: TargetActions["choose"];
}) {
  const { shown, dispatcher, choose } = props;
  const lead = dispatcher?.link ?? null;
  return (
    <StatusText>
      {shown.isGone ? (
        <p>
          <T>This conversation is no longer here. Another one is shown.</T>
        </p>
      ) : null}
      {dispatcher ? (
        <>
          <p>
            <T>
              This conversation only schedules in the background. Settings and reviews are changed
              in its main conversation.
            </T>
          </p>
          {lead === null ? null : (
            <StateActions>
              <YoyoButton
                look="ink"
                onClick={() => choose({ threadId: threadLinkIn(lead)?.threadId ?? lead })}
              >
                <T>Go to the main conversation</T>
              </YoyoButton>
            </StateActions>
          )}
        </>
      ) : null}
      {props.needsConversation === true && shown.conversation === null ? (
        <p>
          <T>Choose a conversation first to change something here.</T>
        </p>
      ) : null}
    </StatusText>
  );
}
