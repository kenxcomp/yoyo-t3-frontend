import type { ModelRole } from "@t3tools/yoyo-link/models";
import { Plural, T, useGT, Var } from "gt-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import { GlassBar } from "../ui/GlassBar";
import { keepFocusInModule } from "../ui/ModuleFrame";
import { useNameList } from "../ui/useNameList";
import { YoyoButton } from "../ui/YoyoButton";
import { draftProblems, draftSize, EMPTY_DRAFT, inheritedDesign, ownDesign } from "./draft";
import { useRoleName } from "./modelCopy";
import { labelOf, routesOf } from "./routes";
import type { StagesProps } from "./Stages";

/** What is not saved yet, over the bottom of the page. */
export function SaveBar(props: StagesProps) {
  const [mark, setMark] = useState<HTMLElement | null>(null);
  const { models } = props;
  const count = draftSize(models.draft);
  if (count === 0) return null;
  const page = mark?.closest('[data-yoyo~="page"]') ?? null;
  const bar = (
    <GlassBar placement="bottom">
      <div data-yoyo="save-text">
        <p>
          <T>
            <Plural n={count} one={<>1 change, used from the next batch of tasks</>}>
              <Var>{count}</Var> changes, used from the next batch of tasks
            </Plural>
          </T>
        </p>
        <Notes {...props} />
      </div>
      <div data-yoyo="save-actions">
        <YoyoButton
          look="text"
          disabled={models.writing.isBusy}
          onClick={() => {
            models.change(() => EMPTY_DRAFT);
            keepFocusInModule();
          }}
        >
          <T context="takes back what is not saved">Undo</T>
        </YoyoButton>
        <YoyoButton
          look="primary"
          disabled={!models.canSave}
          aria-busy={models.writing.isBusy}
          onClick={models.save}
        >
          <T context="saves the changed settings">Save</T>
        </YoyoButton>
      </div>
    </GlassBar>
  );
  return (
    <>
      <span ref={setMark} hidden />
      {mark === null ? null : page === null ? bar : createPortal(bar, page)}
    </>
  );
}

const shorten = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

const NO_PROBLEMS = { unavailable: [], incomplete: [], moved: [] };

/** What the user must know before the click, or why it is not possible. */
function Notes({ data, view, layer, models }: StagesProps) {
  const gt = useGT();
  const roleName = useRoleName();
  const list = useNameList();
  const { draft } = models;
  const { isDesignMoved, ...ofRoles } = draftProblems(draft, data, layer);
  // Without the models the changed roles can't be saved, but the design method can.
  const hasRoles = Object.keys(draft.roles).length > 0 && view.hasCatalog;
  const { unavailable, incomplete, moved } = hasRoles ? ofRoles : NO_PROBLEMS;
  const named = (name: string, values: ReadonlyArray<string>) =>
    values.length === 0
      ? name
      : gt({
          context: "a setting and the value that it has now",
        })`${{ name }} (${{ value: list(values) }})`;
  // The value of this layer, because an inner layer can hide it.
  const own = ownDesign(data, layer);
  const inherited = inheritedDesign(data, layer);
  const prompt = own.prompt ?? inherited.prompt;
  const designNow = [
    (own.mode ?? inherited.mode) === "external-handoff"
      ? gt`Use an external tool`
      : gt`Compare two models`,
    ...(prompt === "" ? [] : [`“${shorten(prompt)}”`]),
  ];
  const routesNow = (role: ModelRole) => {
    const value = data.layers[layer][role];
    return value === undefined ? [] : routesOf(value);
  };
  const movedNames = [
    ...moved.map((role) =>
      named(
        roleName(role),
        routesNow(role).map((route) => labelOf(route, data.catalog)),
      ),
    ),
    ...(isDesignMoved ? [named(gt`Design method`, designNow)] : []),
  ];
  const roles = Object.values(view.roles);
  const isManaged = hasRoles && roles.some((role) => role.isManaged);
  // An inner layer hides the global value, and with it whether a recommendation sets it.
  const isHidden =
    hasRoles &&
    layer === "global" &&
    roles.some((role) => role.isOwn && data.effective[role.role]?.origin !== "global");
  const notes = [
    unavailable.length > 0
      ? gt`First replace what isn't available: ${{ roles: list(unavailable.map(roleName)) }}`
      : null,
    incomplete.length > 0
      ? gt`Not enough models chosen: ${{ roles: list(incomplete.map(roleName)) }}`
      : null,
    isManaged
      ? gt`After saving, this layer no longer follows the recommendation.`
      : isHidden
        ? gt`If Global follows the recommendation, it stops after saving.`
        : null,
    movedNames.length > 0 ? gt`Changed elsewhere just now: ${{ roles: list(movedNames) }}` : null,
  ].filter((note) => note !== null);
  return notes.map((note) => <small key={note}>{note}</small>);
}
