import { T, useGT } from "gt-react";

import { listsEveryTask, type YoyoGroupsSummary, type YoyoHubSummary } from "../connection/model";
import { isUnreadable } from "../hub/hubView";
import type { ModuleContext } from "../modulePlace";
import { StateActions } from "../states/StatePage";
import { TurnOnHubButton } from "../states/TurnOnHubButton";
import { ModuleFrame, StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { hasOpenCleanup } from "./cleanup";
import { GroupsOverview, UnreadableRecords } from "./GroupsOverview";
import { decisionsOf, groupsView, type TaskRow } from "./groupsView";
import { TaskDetail } from "./TaskDetail";
import { TrackState } from "./TrackState";
import { WrapUpPage } from "./WrapUpPage";

import "./groups.css";

export interface GroupsModuleProps extends ModuleContext {
  /** Null until they were read once. */
  readonly groups: YoyoGroupsSummary | null;
  readonly hub: YoyoHubSummary;
  readonly turnOnHub: () => Promise<void>;
}

export function GroupsModule(props: GroupsModuleProps) {
  const { group, task, wrap } = props.place;
  const place = JSON.stringify([group, task, wrap]);
  return (
    <ModuleFrame place={place}>
      <GroupsContent key={place} {...props} />
    </ModuleFrame>
  );
}

function GroupsContent(props: GroupsModuleProps) {
  const gt = useGT();
  const { groups, hub, place, actions, threadTitle, repositoryName } = props;
  if (groups === null) return <TrackState label={gt`Connecting`} />;
  const view = groupsView({ groups, hub, threadTitle });
  if (view.page === "unreadable") {
    return (
      <>
        <TrackState title={<T>The project groups can't be read right now.</T>}>
          <TryAgain refresh={actions.refresh} />
        </TrackState>
        <UnreadableRecords view={view} repositoryName={repositoryName} />
      </>
    );
  }

  const isWanted = ({ group, task }: TaskRow) =>
    group.groupId === place.group && task.taskId === place.task;
  const overview = <Overview {...props} view={view} isComplete={listsEveryTask(groups)} />;
  if (place.wrap) {
    // The bridge no longer offers a task whose cleanup has begun, but its message is still open.
    const begun = [...view.finished, ...view.inProgress].filter(
      (row) => !row.task.settle.available && hasOpenCleanup(row, props.deliveries),
    );
    const all = [...view.wrapUp, ...begun];
    const rows = place.task === null ? all : all.filter(isWanted);
    return (
      <WrapUpPage rows={rows} deliveries={props.deliveries} actions={actions} fallback={overview} />
    );
  }
  if (place.task === null) return overview;
  const wanted = groups.data?.groups.find(
    ({ groupId, tasks }) =>
      groupId === place.group && tasks.some(({ taskId }) => taskId === place.task),
  );
  const task = wanted?.tasks.find(({ taskId }) => taskId === place.task);
  if (wanted === undefined || task === undefined) {
    return (
      <>
        {listsEveryTask(groups) ? (
          <StatusText>
            <p>
              <T>This task is no longer listed.</T>
            </p>
          </StatusText>
        ) : null}
        {overview}
      </>
    );
  }
  const name =
    (task.workerThreadId === null ? null : threadTitle(task.workerThreadId)) ?? task.taskId;
  const decision = decisionsOf(wanted, hub, threadTitle).find((row) => row.task === task) ?? null;
  const row = { name, group: wanted, task };
  return (
    <TaskDetail
      row={row}
      decision={decision}
      canWrapUp={task.settle.available || hasOpenCleanup(row, props.deliveries)}
      actions={actions}
    />
  );
}

function Overview(
  props: GroupsModuleProps & {
    readonly view: ReturnType<typeof groupsView>;
    readonly isComplete: boolean;
  },
) {
  const { view, hub, actions, repositoryName } = props;
  if (view.page === "overview") return <GroupsOverview {...props} />;
  if (view.page === "empty") {
    // A hub that can't be read now may well be on, and its own page says so.
    const canAsk = hub.registration === "active" || isUnreadable(hub.status);
    return (
      <TrackState title={<T>No tasks yet</T>}>
        <p data-yoyo="lead">
          <T>Say in the hub what you want to do. Its progress appears here.</T>
        </p>
        <StateActions>
          {canAsk ? (
            <YoyoButton look="primary" onClick={() => actions.go("hub", { request: true })}>
              <T>New request</T>
            </YoyoButton>
          ) : (
            <TurnOnHubButton turnOnHub={props.turnOnHub} />
          )}
        </StateActions>
      </TrackState>
    );
  }
  return (
    <>
      <TrackState title={<T>This list is incomplete.</T>}>
        <TryAgain refresh={actions.refresh} />
      </TrackState>
      <UnreadableRecords view={view} repositoryName={repositoryName} />
    </>
  );
}

function TryAgain(props: { readonly refresh: () => void }) {
  return (
    <StateActions>
      <YoyoButton look="ink" onClick={props.refresh}>
        <T>Try again</T>
      </YoyoButton>
    </StateActions>
  );
}
