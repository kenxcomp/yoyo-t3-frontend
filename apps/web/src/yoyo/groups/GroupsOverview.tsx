import { Plural, T, useGT, useMessages, Var } from "gt-react";

import type { ModuleContext } from "../modulePlace";
import { openItems, splitSummary } from "../hub/hubView";
import { DotGlyph } from "../ui/DotGlyph";
import { ListRow } from "../ui/ListRow";
import { ModuleTitle } from "../ui/ModuleFrame";
import { Section } from "../ui/Section";
import { StageTrack } from "../ui/StageTrack";
import { YoyoButton } from "../ui/YoyoButton";
import { DecisionButton, openDecision } from "./DecisionButton";
import type { GroupsModuleProps } from "./GroupsModule";
import {
  FINISHED,
  NEEDS_YOU,
  notSettledText,
  reasonText,
  RUNNING,
  STAGE_LABELS,
  UNKNOWN,
} from "./groupsCopy";
import type { DecisionRow, GroupsView, TaskRow } from "./groupsView";
import { LargeTaskTrack, TaskTrack } from "./stages";

const keyOf = ({ group, task }: TaskRow) => `${group.repositoryId} ${group.groupId} ${task.taskId}`;

/** The task that needs the user most, and everything that runs. */
export function GroupsOverview(
  props: Omit<GroupsModuleProps, "groups"> & {
    readonly view: GroupsView;
    readonly isComplete: boolean;
  },
) {
  const { view, actions, repositoryName } = props;
  const { decisions, inProgress, finished, wrapUp } = view;
  const open = ({ group, task }: TaskRow) =>
    actions.go("groups", { group: group.groupId, task: task.taskId });
  const hasRunning = decisions.length > 0 || inProgress.length > 0;
  return (
    <>
      {view.focus === null ? <Calm {...props} /> : <Focus {...props} focus={view.focus} />}
      <div data-yoyo="lists">
        {hasRunning ? (
          <Section caption={<T>In progress</T>}>
            {decisions.map((row) => (
              <OpenDecision
                key={`${row.group.repositoryId} ${row.group.groupId} ${row.decision.decisionId}`}
                row={row}
                actions={actions}
              />
            ))}
            {inProgress.map((row) => (
              <RunningTask key={keyOf(row)} row={row} open={() => open(row)} />
            ))}
          </Section>
        ) : null}
        {finished.length > 0 || wrapUp.length > 0 ? (
          <div data-yoyo={hasRunning ? "ended-tasks" : "section"}>
            {finished.map((row) => (
              <FinishedTask key={keyOf(row)} row={row} open={() => open(row)} />
            ))}
            {wrapUp.length > 0 ? (
              <WrapUpRow count={wrapUp.length} open={() => actions.go("groups", { wrap: true })} />
            ) : null}
          </div>
        ) : null}
        <UnreadableRecords view={view} repositoryName={repositoryName} />
      </div>
    </>
  );
}

function Focus(
  props: Pick<GroupsModuleProps, "hub" | "actions"> & { readonly focus: DecisionRow },
) {
  const { focus, hub, actions } = props;
  const { group, task, name, way } = focus;
  const item =
    way.to === "hub" ? openItems(hub).find(({ version }) => version === way.version) : undefined;
  return (
    <div data-yoyo="frame-top enter">
      <div data-yoyo="meta first">
        <span>{group.repository}</span>
      </div>
      <ModuleTitle>
        <FocusTitle name={name} />
      </ModuleTitle>
      {item === undefined ? null : <p data-yoyo="lead">{splitSummary(item.summary).title}</p>}
      {task === null ? null : <LargeTaskTrack task={task} />}
      <div data-yoyo="actions ways">
        <DecisionButton decision={focus} actions={actions} />
        {task === null ? null : (
          <YoyoButton
            look="ghost"
            onClick={() => actions.go("groups", { group: group.groupId, task: task.taskId })}
          >
            <T>See details</T>
          </YoyoButton>
        )}
      </div>
    </div>
  );
}

function FocusTitle({ name }: { readonly name: string }) {
  const gt = useGT();
  return gt`${{ task: name }} needs your decision`;
}

/** The headline without a decision. It claims nothing that the lists do not prove. */
function Calm({
  view,
  isComplete,
  actions,
}: {
  readonly view: GroupsView;
  readonly isComplete: boolean;
  readonly actions: Pick<ModuleContext["actions"], "refresh">;
}) {
  const { running, waiting, unknown } = view.counts;
  const tasks = running + waiting;
  const asks =
    view.decisions.length > 0 || view.inProgress.some(({ task }) => task.state === "needs_user");
  if (view.calm === "moving") {
    return (
      <div data-yoyo="frame-top enter first">
        <ModuleTitle>
          <T>Everything is moving</T>
        </ModuleTitle>
        <p data-yoyo="lead">
          {waiting === 0 ? (
            <T>
              <Plural n={tasks} one={<>1 task in progress, none is stuck.</>}>
                <Var>{tasks}</Var> tasks in progress, none is stuck.
              </Plural>
            </T>
          ) : (
            <T>
              <Plural n={tasks} one={<>1 task in progress.</>}>
                <Var>{tasks}</Var> tasks in progress.
              </Plural>
            </T>
          )}
        </p>
      </div>
    );
  }
  // An open decision without a focus means that a page of the lists is missing.
  if (!isComplete || asks) {
    return (
      <div data-yoyo="frame-top enter first">
        <ModuleTitle>
          <T>This list is incomplete.</T>
        </ModuleTitle>
        <div data-yoyo="actions ways">
          <YoyoButton look="ink" onClick={actions.refresh}>
            <T>Try again</T>
          </YoyoButton>
        </div>
      </div>
    );
  }
  return (
    <div data-yoyo="frame-top enter first">
      <ModuleTitle>
        <T>Nothing needs you</T>
      </ModuleTitle>
      {unknown === 0 ? null : (
        <p data-yoyo="lead">
          <T>
            <Plural n={unknown} one={<>1 task has an unknown state.</>}>
              <Var>{unknown}</Var> tasks have an unknown state.
            </Plural>
          </T>
        </p>
      )}
    </div>
  );
}

function OpenDecision(props: {
  readonly row: DecisionRow;
  readonly actions: ModuleContext["actions"];
}) {
  const m = useMessages();
  const { row, actions } = props;
  const open = openDecision(row, actions);
  return (
    <ListRow
      shape="track"
      mark={<DotGlyph kind="ask" tone="soft" />}
      text={row.name}
      note={row.group.repository}
      state={m(NEEDS_YOU)}
      {...(open === null ? {} : { onClick: open })}
    />
  );
}

function RunningTask(props: { readonly row: TaskRow; readonly open: () => void }) {
  const m = useMessages();
  const { name, group, task } = props.row;
  const state =
    task.state === "running"
      ? RUNNING
      : task.state === "needs_user"
        ? NEEDS_YOU
        : task.state === "waiting"
          ? reasonText(task.reason.text)
          : UNKNOWN;
  return (
    <ListRow
      shape="track"
      mark={<TaskTrack task={task} />}
      text={name}
      note={group.repository}
      state={m(state)}
      onClick={props.open}
    />
  );
}

function FinishedTask(props: { readonly row: TaskRow; readonly open: () => void }) {
  const m = useMessages();
  const { name, group, task } = props.row;
  return (
    <ListRow
      shape="track"
      mark={<TaskTrack task={task} />}
      text={name}
      note={group.repository}
      state={
        <>
          <span>{m(FINISHED)}</span> · <span>{m(notSettledText(task.settle.reason))}</span>
        </>
      }
      quiet
      onClick={props.open}
    />
  );
}

function WrapUpRow(props: { readonly count: number; readonly open: () => void }) {
  const { count } = props;
  return (
    <ListRow
      shape="track"
      mark={<StageTrack at={STAGE_LABELS.length} state="done" />}
      text={
        <T>
          <Plural n={count} one={<>1 task is finished</>}>
            <Var>{count}</Var> tasks are finished
          </Plural>
        </T>
      }
      state={<T>Ready to wrap up</T>}
      quiet
      onClick={props.open}
    />
  );
}

/** Names what is missing, so that a short list never looks like the whole one. */
export function UnreadableRecords(props: {
  readonly view: Pick<GroupsView, "unreadable">;
  readonly repositoryName: ModuleContext["repositoryName"];
}) {
  const gt = useGT();
  const { unreadable } = props.view;
  if (unreadable.length === 0) return null;
  const names = [...new Set(unreadable.map(props.repositoryName))];
  return (
    <div data-yoyo="section notes">
      {names.map((repository) => (
        <p key={repository ?? ""}>
          {repository === null
            ? gt`Some projects couldn't be read.`
            : gt`The records of ${{ repository }} can't be read.`}
        </p>
      ))}
    </div>
  );
}
