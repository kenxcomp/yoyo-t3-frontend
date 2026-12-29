import type { RetrySession } from "@t3tools/yoyo-link/retry";
import { Plural, T, Var } from "gt-react";
import type { ReactNode } from "react";

import { DotGlyph } from "../ui/DotGlyph";
import type { DotGlyphKind } from "../ui/dots";
import { ListRow } from "../ui/ListRow";
import { Section } from "../ui/Section";
import { useTimes } from "../ui/useTimes";
import type { RetryPageProps } from "./RetryModule";

export function ModelCount({ count }: { readonly count: number }) {
  return (
    <T>
      <Plural n={count} one={<>1 model</>}>
        <Var>{count}</Var> models
      </Plural>
    </T>
  );
}

/** The ways to every other retry of this conversation. */
export function SessionLists(props: RetryPageProps) {
  const { open, earlier } = props.retry;
  return (
    <>
      <Sessions {...props} caption={<T>Still open</T>} sessions={open} glyph="idle" />
      <Sessions {...props} caption={<T>Earlier retries</T>} sessions={earlier} glyph="done" />
    </>
  );
}

function Sessions(
  props: Pick<RetryPageProps, "actions" | "conversation"> & {
    readonly caption: ReactNode;
    readonly sessions: ReadonlyArray<RetrySession>;
    readonly glyph: DotGlyphKind;
  },
) {
  const times = useTimes();
  const { sessions, actions, conversation } = props;
  if (sessions.length === 0) return null;
  return (
    <Section caption={props.caption}>
      {sessions.map(({ sessionId, createdAt, candidates }) => (
        <ListRow
          key={sessionId}
          quiet
          mark={<DotGlyph kind={props.glyph} tone="soft" />}
          text={times.full(createdAt)}
          state={<ModelCount count={candidates.length} />}
          onClick={() =>
            actions.go("retry", { thread: conversation.threadId, part: `session:${sessionId}` })
          }
        />
      ))}
    </Section>
  );
}
