import { useEffect, useEffectEvent, useState } from "react";

import type { CleanupLook, Delivery } from "../delivery/delivery";
import type { ModuleActions } from "../modulePlace";
import {
  attemptOf,
  afterLook,
  afterStart,
  type CleanupEntry,
  cleanupTask,
  deliveryOf,
  entryKey,
  type LookState,
  readyWith,
  stageOf,
  taskKey,
} from "./cleanup";
import type { TaskRow } from "./groupsView";

const entriesOf = (rows: ReadonlyArray<TaskRow>): ReadonlyArray<CleanupEntry> =>
  rows.map((row) => ({ key: entryKey(row), row, state: { is: "looking", seen: null } }));

const NOT_CHECKED: CleanupLook = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
};

/**
 * The tasks that were ready when the page opened. A task leaves the lists of the bridge when its
 * cleanup begins, so the page keeps its own list until it is closed.
 */
export function useCleanup(input: {
  readonly rows: ReadonlyArray<TaskRow>;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  readonly actions: Pick<ModuleActions, "lookAtCleanup" | "startCleanup">;
}) {
  const { rows, deliveries, actions } = input;
  const [entries, setEntries] = useState(() => entriesOf(rows));
  const [isStarting, setStarting] = useState(false);
  if (entries.length === 0 && rows.length > 0) setEntries(entriesOf(rows));

  const change = (key: string, next: (state: LookState) => LookState) =>
    setEntries((before) =>
      before.map((entry) => (entry.key === key ? { ...entry, state: next(entry.state) } : entry)),
    );
  /** The lead can have changed since the page opened. */
  const latest = (entry: CleanupEntry): TaskRow =>
    rows.find((row) => entryKey(row) === entry.key) ?? entry.row;

  const nextLook = entries.find(({ state }) => state.is === "looking")?.key ?? null;
  const look = useEffectEvent((key: string): Promise<CleanupLook> => {
    const entry = entries.find((candidate) => candidate.key === key);
    return entry === undefined
      ? Promise.resolve(NOT_CHECKED)
      : actions.lookAtCleanup(cleanupTask(latest(entry))).catch(() => NOT_CHECKED);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the bridge for one preview after another while the page is open
  useEffect(() => {
    if (nextLook === null) return;
    let isActive = true;
    void look(nextLook).then((result) => {
      if (!isActive) return;
      setEntries((before) =>
        before.map((entry) =>
          entry.key === nextLook && entry.state.is === "looking"
            ? { ...entry, state: afterLook(result, entry.state.seen) }
            : entry,
        ),
      );
    });
    return () => {
      isActive = false;
    };
  }, [nextLook]);

  const start = async () => {
    if (isStarting) return;
    const confirmed = entries.flatMap((entry) => {
      const stage = stageOf(entry, deliveries);
      return stage.is === "ready"
        ? [
            {
              task: cleanupTask(entry.row),
              preview: stage.preview,
              shownAttempt: deliveryOf(entry, deliveries)?.attempt ?? 0,
            },
          ]
        : [];
    });
    if (confirmed.length === 0) return;
    setStarting(true);
    await actions
      .startCleanup(confirmed, (task, result) =>
        change(taskKey(task), (state) => afterStart(state, result)),
      )
      .catch(() => undefined);
    setStarting(false);
  };

  /** Shows the difference that stopped a task, or asks again if there is nothing to show yet. */
  const lookAgain = (key: string) => {
    const entry = entries.find((candidate) => candidate.key === key);
    if (entry === undefined) return;
    const { state } = entry;
    const delivery = deliveryOf(entry, deliveries);
    const seen = delivery === null ? null : attemptOf(delivery);
    setEntries((before) =>
      before.map((candidate) =>
        candidate.key !== key
          ? candidate
          : {
              ...candidate,
              row: latest(entry),
              state:
                state.is === "changed" && state.preview !== null
                  ? readyWith(state.preview)
                  : { is: "looking", seen },
            },
      ),
    );
  };

  return { entries, isStarting, start, lookAgain };
}
