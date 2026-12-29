import { T } from "gt-react";

import { StateActions } from "../states/StatePage";
import { ModuleTitle } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { Candidates } from "./Candidates";
import type { SessionPageProps } from "./RetryModule";
import { RetryTop } from "./RetryTop";
import { StartStatus } from "./StartStatus";
import { useStart } from "./useStart";

/** A retry that no model has begun. */
export function PreparedPage(props: SessionPageProps) {
  const { session, retryWrites: writes } = props;
  const starting = useStart(props);
  return (
    <>
      <RetryTop {...props} back={<T>Another round</T>}>
        <ModuleTitle>
          {starting.isStarting ? (
            <T context="a retry whose message was sent">Starting…</T>
          ) : (
            <T>Ready, but not started</T>
          )}
        </ModuleTitle>
      </RetryTop>
      <StartStatus starting={starting} />
      <Candidates {...props} />
      <div data-yoyo="below-fork">
        <StateActions>
          <YoyoButton
            look="primary"
            disabled={!starting.canStart || !writes.canWrite}
            aria-busy={starting.isBusy}
            onClick={starting.start}
          >
            <T context="begins a retry">Start</T>
          </YoyoButton>
          <YoyoButton
            look="text"
            disabled={starting.isBusy || !writes.canWrite}
            onClick={() =>
              writes.change({
                action: "session.close",
                params: { sessionId: session.sessionId, outcome: "cancelled", winnerId: null },
              })
            }
          >
            <T>Cancel this retry</T>
          </YoyoButton>
        </StateActions>
      </div>
    </>
  );
}
