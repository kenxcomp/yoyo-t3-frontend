import type { RetryCandidate, RetryFile, RetrySession } from "@t3tools/yoyo-link/retry";
import { Plural, T, Var } from "gt-react";
import { useState } from "react";

import type { ModuleActions } from "../modulePlace";
import type { CandidateFiles } from "../target/targetContext";
import { Section } from "../ui/Section";
import { YoyoButton } from "../ui/YoyoButton";
import { isHidden, shownFiles } from "./retryView";

const PAGE = 100;

const lines = (added: number, removed: number) => `+${added} −${removed}`;

/** The files of one result. The list of a hidden retry never has a name that a model has chosen. */
export function Changes(props: {
  readonly session: RetrySession;
  readonly candidate: RetryCandidate;
  readonly files: CandidateFiles | "loading" | null;
  readonly openConversation: ModuleActions["openConversation"];
}) {
  const { session, candidate, files, openConversation } = props;
  const thread = isHidden(session) ? null : candidate.threadId;
  return (
    <Section caption={<T>Main changes</T>}>
      {candidate.diff.state === "none" ? (
        <p>
          <T>No changes</T>
        </p>
      ) : files === "loading" ? (
        <p data-yoyo="notes">
          <T context="the page asks for the files of a result">Reading the changes…</T>
        </p>
      ) : files === null || candidate.diff.state === "unavailable" ? (
        <p>
          <T>The changes can't be read</T>
        </p>
      ) : (
        <Files session={session} files={files} />
      )}
      {thread === null ? null : (
        <YoyoButton look="text" onClick={() => openConversation({ thread })}>
          <T>See all changes in T3</T>
        </YoyoButton>
      )}
    </Section>
  );
}

function Files(props: { readonly session: RetrySession; readonly files: CandidateFiles }) {
  const [limit, setLimit] = useState(PAGE);
  const { files, withheld } = shownFiles(props.session, props.files.files);
  if (files.length === 0 && withheld === null) {
    return (
      <p>
        <T>No changes</T>
      </p>
    );
  }
  return (
    <>
      <ul>
        {files.slice(0, limit).map((file) => (
          <li key={file.path} data-yoyo="file">
            <span>{file.path}</span>
            <FileLines file={file} />
          </li>
        ))}
      </ul>
      {files.length > limit ? (
        <YoyoButton look="text" onClick={() => setLimit(limit + PAGE)}>
          <T context="shows the rest of a list">More</T>
        </YoyoButton>
      ) : null}
      {withheld === null ? null : (
        <p data-yoyo="file">
          <span>
            <T>
              <Plural
                n={withheld.count}
                one={<>1 new file. Its name appears when the models are revealed.</>}
              >
                <Var>{withheld.count}</Var> new files. Their names appear when the models are
                revealed.
              </Plural>
            </T>
          </span>
          <small>{lines(withheld.added, withheld.removed)}</small>
        </p>
      )}
      {props.files.isComplete ? null : (
        <p data-yoyo="notes">
          <T>There are more files than this list shows.</T>
        </p>
      )}
    </>
  );
}

function FileLines({ file }: { readonly file: RetryFile }) {
  const { added, removed } = file;
  return (
    <small>{added === null || removed === null ? <T>Binary</T> : lines(added, removed)}</small>
  );
}
