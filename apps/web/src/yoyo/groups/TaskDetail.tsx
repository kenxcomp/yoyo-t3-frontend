import type { GroupTask } from "@t3tools/yoyo-link/groups";
import { msg, type Msg, T, useGT, useMessages } from "gt-react";
import { useId } from "react";

import type { ModuleActions } from "../modulePlace";
import { BackLink } from "../ui/BackLink";
import { Chevron } from "../ui/Chevron";
import type { DotGlyphKind } from "../ui/dots";
import { DotGlyph } from "../ui/DotGlyph";
import { isWebLink } from "../ui/links";
import { DetailsRow, ListRow } from "../ui/ListRow";
import { ModuleTitle } from "../ui/ModuleFrame";
import { Section } from "../ui/Section";
import type { StageStep } from "../ui/StageTrack";
import { YoyoButton } from "../ui/YoyoButton";
import { DecisionButton } from "./DecisionButton";
import { reasonText, STAGE_LABELS, UNKNOWN } from "./groupsCopy";
import type { DecisionRow, TaskRow } from "./groupsView";
import { LargeTaskTrack, stepsOf } from "./stages";

const STEP_STATES: Record<StageStep, string | Msg> = {
  done: msg({ context: "step of a task" })`Done`,
  current: msg({ context: "step of a task" })`Now`,
  open: msg({ context: "step of a task" })`Not yet`,
  unknown: UNKNOWN,
};

const CURRENT: Record<GroupTask["state"], DotGlyphKind> = {
  needs_user: "ask",
  waiting: "hold",
  running: "run",
  done: "done",
  unknown: "idle",
};
const GLYPHS: Record<Exclude<StageStep, "current">, DotGlyphKind> = {
  done: "done",
  open: "idle",
  unknown: "off",
};

/** One task with its stages and its facts. Nothing is approved here. */
export function TaskDetail(props: {
  readonly row: TaskRow;
  /** The open decision of this task. */
  readonly decision: DecisionRow | null;
  /** Also while a cleanup is under way, because its page has the state. */
  readonly canWrapUp: boolean;
  readonly actions: ModuleActions;
}) {
  const m = useMessages();
  const { row, decision, canWrapUp, actions } = props;
  const { name, group, task } = row;
  const { workerThreadId } = task;
  return (
    <>
      <div data-yoyo="frame-top enter">
        <BackToGroups go={actions.go} />
        <div data-yoyo="meta">
          <span>{group.repository}</span>
        </div>
        <ModuleTitle>{name}</ModuleTitle>
        <p data-yoyo="lead">{m(reasonText(task.reason.text))}</p>
        <LargeTaskTrack task={task} />
        <div data-yoyo="actions ways">
          {decision === null ? null : <DecisionButton decision={decision} actions={actions} />}
          {canWrapUp ? (
            <YoyoButton
              look={decision === null ? "primary" : "ghost"}
              onClick={() =>
                actions.go("groups", { wrap: true, group: group.groupId, task: task.taskId })
              }
            >
              <T context="Yoyo page: button that cleans up after a finished task">Wrap up</T>
            </YoyoButton>
          ) : null}
          {/* The lead's button has the same name, and only the lead takes the decision. */}
          {workerThreadId === null || decision?.way.to === "lead" ? null : (
            <YoyoButton
              look="ghost"
              onClick={() => actions.openConversation({ thread: workerThreadId })}
            >
              <T>Open conversation</T>
            </YoyoButton>
          )}
        </div>
      </div>
      <div data-yoyo="lists">
        <Section caption={<T>Steps</T>}>
          {stepsOf(task).map((step, index) => (
            <ListRow
              key={task.steps[index]?.name ?? index}
              mark={
                <DotGlyph
                  kind={step === "current" ? CURRENT[task.state] : GLYPHS[step]}
                  tone={step === "current" ? "ink" : "soft"}
                />
              }
              text={m(STAGE_LABELS[index])}
              state={m(STEP_STATES[step])}
            />
          ))}
          <div data-yoyo="ended-tasks">
            {task.pr.url === null ? null : <PullRequest url={task.pr.url} />}
            <DetailsRow mark={null} text={<T>Show details</T>} quiet>
              <Facts task={task} />
            </DetailsRow>
          </div>
        </Section>
      </div>
    </>
  );
}

export function BackToGroups({ go }: Pick<ModuleActions, "go">) {
  return (
    <BackLink onClick={() => go("groups")}>
      <T>Project groups</T>
    </BackLink>
  );
}

function PullRequest({ url }: { readonly url: string }) {
  const id = useId();
  const cells = (
    <>
      <span />
      <span data-yoyo="row-text">{url}</span>
      <span id={id} data-yoyo="row-state">
        <T>Pull request</T>
      </span>
    </>
  );
  return isWebLink(url) ? (
    <a href={url} target="_blank" rel="noreferrer" aria-labelledby={id} data-yoyo="row">
      {cells}
      <Chevron />
    </a>
  ) : (
    <div data-yoyo="row">{cells}</div>
  );
}

function Facts({ task }: { readonly task: GroupTask }) {
  const gt = useGT();
  const m = useMessages();
  const facts = [
    [gt`Branch`, task.branch],
    [gt`Commit`, task.commit],
    [gt({ context: "a run of an agent" })`Run`, task.runId],
  ] as const;
  return (
    <dl data-yoyo="facts">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? m(UNKNOWN)}</dd>
        </div>
      ))}
    </dl>
  );
}
