import { T, useGT } from "gt-react";
import { useState } from "react";

import { Chevron } from "../ui/Chevron";
import { YoyoPopover } from "../ui/YoyoPopover";
import type { ShownPlace, TargetProject } from "./target";
import type { TargetActions } from "./targetContext";

const SHOWN_AT_FIRST = 8;
const FILTER_ABOVE = 12;

const projectName = ({ name, folder }: TargetProject) =>
  folder === null ? name : `${name} (${folder})`;

const placeName = ({ project, conversation }: ShownPlace) =>
  conversation === null
    ? projectName(project)
    : `${projectName(project)} · ${conversation.title.trim() || conversation.threadId}`;

/** What a page is about, where it can't be changed. */
export function PlaceLine(props: { readonly shown: ShownPlace }) {
  return <p data-yoyo="place">{placeName(props.shown)}</p>;
}

/** What a module is about, and the way to another project or conversation. */
export function TargetChooser(props: {
  readonly projects: ReadonlyArray<TargetProject>;
  readonly shown: ShownPlace;
  readonly choose: TargetActions["choose"];
}) {
  const gt = useGT();
  const { projects, shown, choose } = props;
  const place = placeName(shown);
  return (
    <YoyoPopover
      title={<T>Choose a project and a conversation</T>}
      triggerLook="place"
      triggerName={gt`Project and conversation: ${{ place }}`}
      align="start"
      trigger={
        <>
          {place}
          <Chevron />
        </>
      }
    >
      {(close) => (
        <Places
          projects={projects}
          shown={shown}
          choose={(choice) => {
            close();
            choose(choice);
          }}
        />
      )}
    </YoyoPopover>
  );
}

function Places(props: Parameters<typeof TargetChooser>[0]) {
  const gt = useGT();
  const { projects, shown, choose } = props;
  const [filter, setFilter] = useState("");
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const wanted = filter.trim().toLocaleLowerCase();
  const total = projects.reduce((sum, { conversations }) => sum + conversations.length, 0);
  return (
    <>
      {total > FILTER_ABOVE ? (
        <div data-yoyo="dialog-field dialog-search">
          <input
            aria-label={gt`Filter`}
            placeholder={gt`Filter`}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
      ) : null}
      {projects.map((project) => {
        const isNamed = projectName(project).toLocaleLowerCase().includes(wanted);
        const found = isNamed
          ? project.conversations
          : project.conversations.filter(({ title }) => title.toLocaleLowerCase().includes(wanted));
        if (found.length === 0 && !isNamed) return null;
        const isWhole = wanted !== "" || whole.has(project.checkoutId);
        const rows = isWhole ? found : found.slice(0, SHOWN_AT_FIRST);
        return (
          <section key={project.checkoutId} aria-label={projectName(project)}>
            <h3 data-yoyo="dialog-caption">{projectName(project)}</h3>
            {rows.map(({ threadId, title }) => (
              <button
                key={threadId}
                type="button"
                data-yoyo="choice"
                data-plain=""
                aria-current={shown.conversation?.threadId === threadId ? "true" : undefined}
                onClick={() => choose({ threadId })}
              >
                {title.trim() || threadId}
              </button>
            ))}
            {rows.length < found.length ? (
              <button
                type="button"
                data-yoyo="aside"
                onClick={() => setWhole(new Set(whole).add(project.checkoutId))}
              >
                <T context="shows the rest of a list">More</T>
              </button>
            ) : null}
            {isNamed ? (
              <button
                type="button"
                data-yoyo="aside"
                onClick={() => choose({ checkoutId: project.checkoutId })}
              >
                <T>Only this project</T>
              </button>
            ) : null}
          </section>
        );
      })}
    </>
  );
}
