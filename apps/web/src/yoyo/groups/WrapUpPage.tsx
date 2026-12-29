import { Plural, T, Var } from "gt-react";
import type { ReactNode } from "react";

import type { Delivery } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import { Details } from "../ui/Details";
import { GlassSlab } from "../ui/GlassSlab";
import { ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { type CleanupCounts, type CleanupStage, countRemovals, stageOf } from "./cleanup";
import { CleanupRow } from "./CleanupRow";
import type { TaskRow } from "./groupsView";
import { RemovedThings } from "./RemovedThings";
import { BackToGroups } from "./TaskDetail";
import { useCleanup } from "./useCleanup";

/** T3 has the message for the cleanup. */
const ASKED: ReadonlySet<CleanupStage["is"]> = new Set(["asked", "slow", "cleaning", "settled"]);

/** One confirmation for all finished tasks. Each one is checked, sent and recorded on its own. */
export function WrapUpPage(props: {
  readonly rows: ReadonlyArray<TaskRow>;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly actions: ModuleActions;
  /** Without a task to wrap up. */
  readonly fallback: ReactNode;
}) {
  const { deliveries, actions } = props;
  const { entries, isStarting, start, lookAgain } = useCleanup(props);
  if (entries.length === 0) return props.fallback;

  const tasks = entries.map((entry) => ({ entry, stage: stageOf(entry, deliveries) }));
  const total = tasks.length;
  const settled = tasks.filter(({ stage }) => stage.is === "settled").length;
  const ready = tasks.flatMap(({ entry, stage }) =>
    stage.is === "ready" ? [{ entry, preview: stage.preview }] : [],
  );
  // A preview that arrives just before the click would be confirmed without having been seen.
  const isLooking = tasks.some(({ stage }) => stage.is === "looking");
  const isAsked = tasks.some(({ stage }) => ASKED.has(stage.is));
  const isOver =
    isAsked && tasks.every(({ stage }) => stage.is !== "ready" && stage.is !== "looking");
  return (
    <>
      <div data-yoyo="frame-top enter">
        <BackToGroups go={actions.go} />
        <ModuleTitle>
          <T>
            <Plural n={total} one={<>Wrap up 1 finished task</>}>
              Wrap up <Var>{total}</Var> finished tasks
            </Plural>
          </T>
        </ModuleTitle>
        <p data-yoyo="lead">
          <T>The code is merged. This only removes the temporary files they left.</T>
        </p>
      </div>
      {settled === 0 ? null : (
        <StatusText>
          <p>
            <T>
              <Var>{settled}</Var> of <Var>{total}</Var> wrapped up
            </T>
          </p>
        </StatusText>
      )}
      <div data-yoyo="cleanups">
        {tasks.map(({ entry, stage }) => (
          <CleanupRow
            key={entry.key}
            entry={entry}
            stage={stage}
            lookAgain={() => lookAgain(entry.key)}
            actions={actions}
          />
        ))}
      </div>
      {isOver ? null : (
        <div>
          <GlassSlab aura>
            <div data-yoyo="confirm">
              {ready.length === 0 ? null : (
                <Removal counts={countRemovals(ready.map(({ preview }) => preview))} />
              )}
              <YoyoButton
                look="primary"
                disabled={ready.length === 0 || isLooking || isStarting}
                onClick={() => void start()}
              >
                <T>Start cleanup</T>
              </YoyoButton>
            </div>
          </GlassSlab>
          <p data-yoyo="limits">
            <T>
              The cleanup checks each one again and keeps what it can't confirm. Files that Git
              ignores, and recorded branches of folders that no longer have them checked out, aren't
              listed here.
            </T>
          </p>
        </div>
      )}
      {ready.length === 0 ? null : (
        <div>
          <Details summary={<T>See what is removed</T>}>
            {ready.map(({ entry, preview }) => (
              <RemovedThings key={entry.key} name={entry.row.name} preview={preview} />
            ))}
          </Details>
        </div>
      )}
    </>
  );
}

/** An upper limit, because the owner checks everything again before it removes something. */
function Removal({ counts }: { readonly counts: CleanupCounts }) {
  const { folders, simulators, buildOutputs } = counts;
  return (
    <div data-yoyo="removal">
      <p>
        <T>
          <Plural
            n={folders}
            one={<>Removes up to 1 temporary folder and the temporary branches of these tasks</>}
          >
            Removes up to <Var>{folders}</Var> temporary folders and the temporary branches of these
            tasks
          </Plural>
        </T>
      </p>
      {simulators === 0 ? null : (
        <p>
          <T>
            <Plural n={simulators} one={<>1 simulator</>}>
              <Var>{simulators}</Var> simulators
            </Plural>
          </T>
        </p>
      )}
      {buildOutputs === 0 ? null : (
        <p>
          <T>
            <Plural n={buildOutputs} one={<>1 build output</>}>
              <Var>{buildOutputs}</Var> build outputs
            </Plural>
          </T>
        </p>
      )}
    </div>
  );
}
