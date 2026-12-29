import { T, Var } from "gt-react";
import type { ReactNode } from "react";

import { PlaceLine } from "../target/TargetChooser";
import { BackLink } from "../ui/BackLink";
import { StatusText } from "../ui/ModuleFrame";
import type { RetryPageProps } from "./RetryModule";

/** The way back, what the page is about, and its title. The rounds are the start of a retry. */
export function RetryTop(
  props: Pick<RetryPageProps, "shown" | "conversation" | "actions"> & {
    readonly back: ReactNode;
    readonly children: ReactNode;
  },
) {
  const thread = props.conversation.threadId;
  return (
    <div data-yoyo="frame-top enter">
      <BackLink onClick={() => props.actions.go("retry", { thread, part: "new" })}>
        {props.back}
      </BackLink>
      <PlaceLine shown={props.shown} />
      {props.children}
    </div>
  );
}

/** While code of this folder is changing, a retry would begin with half of it. */
export function FolderNote({
  shown,
  conversation,
}: Pick<RetryPageProps, "shown" | "conversation">) {
  const { folder, threadId } = conversation;
  const working = conversation.isWorking
    ? conversation
    : shown.project.conversations.find(
        (other) =>
          other.isWorking &&
          other.threadId !== threadId &&
          folder !== null &&
          other.folder === folder,
      );
  if (working === undefined) return null;
  const title = working.title.trim() || working.threadId;
  return (
    <StatusText>
      <p>
        <T>
          A conversation is changing code in this folder: <Var>{title}</Var>. Wait until it stops.
        </T>
      </p>
    </StatusText>
  );
}
