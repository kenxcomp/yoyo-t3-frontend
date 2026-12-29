import type { BridgeContexts } from "@t3tools/yoyo-link/bridge";
import type { ModelLayer } from "@t3tools/yoyo-link/models";
import { useState } from "react";

import type { ModelsSummary } from "../connection/model";
import { checkoutKey, type ShownPlace } from "../target/target";
import type { TargetModuleProps } from "../target/targetContext";
import { useWrite } from "../target/useWrite";
import { useWindowMemory, windowMemory } from "../target/windowMemory";
import type { ModelsWrite, WriteOutcome } from "../writes/write";
import {
  afterSave,
  draftSize,
  EMPTY_DRAFT,
  type LayerDraft,
  type MovedValues,
  movedValues,
  saveChange,
  type SavedResult,
  savedResult,
} from "./draft";
import { modelsView } from "./modelsView";

const drafts = windowMemory<LayerDraft>(EMPTY_DRAFT);

/** What a draft belongs to, also after a restart of the bridge. */
const draftKey = (
  { project, conversation, taskId }: ShownPlace,
  layer: ModelLayer,
  contexts: BridgeContexts,
): string => {
  const threadId = conversation?.threadId ?? null;
  switch (layer) {
    case "global":
      return JSON.stringify([layer]);
    case "project":
      return JSON.stringify([layer, checkoutKey(contexts, project.checkoutId)]);
    case "thread":
      return JSON.stringify([layer, threadId]);
    case "task":
      return JSON.stringify([layer, threadId, taskId]);
  }
};

const taskPlace = ({ group, taskId }: ShownPlace, layer: ModelLayer): ModelsWrite["task"] =>
  layer !== "task" || group === null || taskId === null
    ? null
    : {
        repositoryId: group.repositoryId,
        groupId: group.groupId,
        leadThreadId: group.leadThreadId,
        taskId,
      };

const isSameValues = (left: MovedValues | null, right: MovedValues | null) =>
  JSON.stringify(left) === JSON.stringify(right);

/** The drafts of the layers, and what the page can write. */
export function useModels(
  props: TargetModuleProps,
  given: {
    readonly shown: ShownPlace;
    readonly layer: ModelLayer;
    readonly read: ModelsSummary | null;
  },
) {
  const { shown, layer, read } = given;
  const writing = useWrite("models", props);
  const [entries, change] = useWindowMemory(drafts);
  const [saved, setSaved] = useState<{
    readonly key: string;
    readonly result: SavedResult;
  } | null>(null);
  /** The values from elsewhere that were on the screen when a click has saved nothing. */
  const [seen, setSeen] = useState<{
    readonly key: string;
    readonly values: MovedValues | null;
    /** The bridge has found the change, so the values are those of the read after this one. */
    readonly after?: ModelsSummary;
  } | null>(null);
  /** The page starts again from what is saved after each "Undo". */
  const [undone, setUndone] = useState(0);
  const { contexts } = props.view;
  const key = draftKey(shown, layer, contexts);
  const draft = entries.get(key) ?? EMPTY_DRAFT;
  const data = read?.data ?? null;
  const view = data === null ? null : modelsView(data, layer);
  const conversation = shown.conversation?.threadId ?? null;
  const dispatcher = writing.dispatcher ?? (view?.isDispatcher === true ? { link: null } : null);
  const canWrite = view !== null && dispatcher === null && !writing.isBusy;
  // The catalog comes through a conversation. The design method and a deletion need none.
  const canChoose = canWrite && conversation !== null && view.hasCatalog;

  const send = (
    given: Pick<ModelsWrite, "change" | "expected">,
    after: (outcome: WriteOutcome) => void,
  ) => {
    if (read === null || data === null || !canWrite) return;
    const { target } = read;
    setSaved(null);
    writing.write(
      {
        module: "models",
        instanceId: props.view.instanceId,
        target,
        threadScope: target.threadId === null ? null : data.scope.threadScope,
        conversation,
        task: taskPlace(shown, layer),
        ...given,
      },
      after,
    );
  };

  const isChangingRoles = Object.keys(draft.roles).length > 0;
  const revision = read?.revision ?? null;
  const save = data === null ? null : saveChange(draft, { data, revision, layer });
  const canSave = save !== null && (isChangingRoles ? canChoose : canWrite);
  const moved = data === null ? null : movedValues(draft, data, layer);
  if (seen?.after !== undefined && seen.key === key && read !== null && seen.after !== read) {
    setSeen({ key, values: moved });
  }
  const isSeen =
    writing.outcome?.status === "changed" &&
    seen?.key === key &&
    seen.after === undefined &&
    isSameValues(seen.values, moved);

  const changeDraft = (next: (now: LayerDraft) => LayerDraft) => {
    setSaved(null);
    writing.clear();
    change(key, next);
  };

  return {
    view,
    draft,
    writing,
    dispatcher,
    canWrite,
    /** The models of the roles can be chosen. */
    canChoose,
    /** How much of the shown layer the last click has saved. */
    saved: saved?.key === key ? saved.result : null,
    sizeOf: (of: ModelLayer) =>
      draftSize(entries.get(draftKey(shown, of, contexts)) ?? EMPTY_DRAFT),
    change: changeDraft,
    undone,
    undo: () => {
      changeDraft(() => EMPTY_DRAFT);
      setUndone((count) => count + 1);
    },
    canSave,
    save: () => {
      if (save === null || !canSave) return;
      // A read has found it before the bridge could. The click may have come before the note.
      if (moved !== null && !isSeen) {
        setSeen({ key, values: moved });
        writing.report({ status: "changed" });
        return;
      }
      send(save, (outcome) => {
        if (outcome.status === "changed" && read !== null) {
          setSeen({ key, values: null, after: read });
        }
        if (outcome.status !== "done") return;
        const result = savedResult(outcome.result);
        change(key, (now) => afterSave(now, draft, result));
        setSaved({ key, result });
      });
    },
    changePreset: (
      action: Extract<ModelsWrite["change"], { action: "preset.save" | "preset.delete" }>,
      done: () => void,
    ) => {
      if (revision === null) return;
      send({ expected: revision, change: action }, ({ status }) => {
        if (status === "done") done();
      });
    },
  };
}

export type Models = ReturnType<typeof useModels>;
