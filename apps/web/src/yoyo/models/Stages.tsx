import type { BridgeModels, ModelLayer, ModelRole } from "@t3tools/yoyo-link/models";
import { T, useGT, Var } from "gt-react";
import { useId, useState } from "react";

import { ModelCount } from "../retry/SessionLists";
import { Chevron } from "../ui/Chevron";
import { YoyoPopover } from "../ui/YoyoPopover";
import { changeRole, type DraftedRole, draftedRole } from "./draft";
import { DesignMethod, draftedDesign } from "./DesignMethod";
import { useEffortName, useOriginText, useRoleName, useStageName } from "./modelCopy";
import { GROUP_SIZE, isGroup, MODEL_STAGES, type ModelStage, type ModelsView } from "./modelsView";
import { Origin } from "./Origin";
import { RolePopover } from "./RolePopover";
import { labelOf } from "./routes";
import type { Models } from "./useModels";

export interface StagesProps {
  readonly data: BridgeModels;
  readonly view: ModelsView;
  readonly layer: ModelLayer;
  readonly models: Models;
}

/** The maker's name says nothing in a list where every model has its own. */
const shortLabel = (label: string) => label.replace(/^Claude (?=\S)/, "");

/** The one thinking depth of all routes, or null. */
export const commonEffort = (routes: DraftedRole["routes"]): string | null => {
  const [first, ...rest] = routes ?? [];
  return first !== undefined && rest.every(({ effort }) => effort === first.effort)
    ? first.effort
    : null;
};

/** The five stages of the work. One is open at a time. */
export function Stages(props: StagesProps) {
  const [open, setOpen] = useState<ModelStage | null>("build");
  return (
    <div data-yoyo="work">
      {MODEL_STAGES.map(({ id, roles }) => (
        <Stage
          key={id}
          {...props}
          stage={id}
          roles={roles}
          isOpen={open === id}
          toggle={() => setOpen(open === id ? null : id)}
        />
      ))}
    </div>
  );
}

function Stage(
  props: StagesProps & {
    readonly stage: ModelStage;
    readonly roles: ReadonlyArray<ModelRole>;
    readonly isOpen: boolean;
    readonly toggle: () => void;
  },
) {
  const stageName = useStageName();
  const { data, view, layer, models, stage } = props;
  const design = stage === "design" ? draftedDesign(models.draft, data, layer, view.design) : null;
  const isExternal = design?.mode === "external-handoff";
  const shown = (isExternal ? [] : props.roles).map((role) => ({
    role,
    drafted: draftedRole(models.draft, data, layer, view.roles[role]),
  }));
  const own =
    shown.filter(({ drafted }) => drafted.isOwn).length + (design?.isOwn === true ? 1 : 0);
  return (
    <details open={props.isOpen} data-yoyo="work-stage">
      <summary
        data-yoyo="row"
        onClick={(event) => {
          event.preventDefault();
          props.toggle();
        }}
      >
        <span data-yoyo="row-text">{stageName(stage)}</span>
        <span data-yoyo="row-state">
          {layer !== "global" && own > 0 ? (
            <T>
              <Var name="count">{own}</Var> changed in this layer
            </T>
          ) : isExternal ? (
            <T>Use an external tool</T>
          ) : (
            <ModelsOf data={data} roles={shown.map(({ drafted }) => drafted)} />
          )}
        </span>
        <Chevron />
      </summary>
      <div data-yoyo="roles">
        {design === null ? null : (
          <DesignMethod
            key={`${layer}:${models.undone}`}
            data={data}
            layer={layer}
            models={models}
            design={design}
          />
        )}
        {shown.map(({ role, drafted }) => (
          <Role key={role} {...props} role={role} drafted={drafted} />
        ))}
      </div>
    </details>
  );
}

/** The model of a stage, or how many it has. Nothing while one of them is not known. */
function ModelsOf(props: {
  readonly data: BridgeModels;
  readonly roles: ReadonlyArray<DraftedRole>;
}) {
  const routes = props.roles.flatMap((role) => role.routes ?? []);
  const [first] = routes;
  if (first === undefined || props.roles.some((role) => role.routes === null)) return null;
  const count = new Set(routes.map(({ provider, model }) => JSON.stringify([provider, model])))
    .size;
  return count === 1 ? labelOf(first, props.data.catalog) : <ModelCount count={count} />;
}

function Role(props: StagesProps & { readonly role: ModelRole; readonly drafted: DraftedRole }) {
  const gt = useGT();
  const id = useId();
  const roleName = useRoleName();
  const effortName = useEffortName();
  const originText = useOriginText();
  const { data, layer, models, role, drafted } = props;
  const { routes } = drafted;
  const [first] = routes ?? [];
  const label = first === undefined ? null : labelOf(first, data.catalog);
  const value =
    routes !== null && routes.length > 1 ? gt`${{ count: routes.length }} different models` : label;
  const effort = commonEffort(routes);
  const effortText =
    routes === null || routes.length === 0
      ? null
      : effort === null
        ? gt({ context: "the thinking depths of several models" })`They differ`
        : effortName(effort);
  const gone = drafted.isAvailable === false ? gt`not available now` : null;
  const notes = [
    originText(drafted.origin),
    drafted.isManaged ? gt`follows the recommendation` : null,
    gone,
  ].filter((note) => note !== null);
  const name = roleName(role);
  const size = GROUP_SIZE[role];
  return (
    <YoyoPopover
      title={
        size === undefined ? (
          name
        ) : size.min === size.max ? (
          <T>
            <Var name="role">{name}</Var>, choose <Var name="count">{size.min}</Var> different
            models
          </T>
        ) : (
          <T>
            <Var name="role">{name}</Var>, choose <Var name="min">{size.min}</Var> to{" "}
            <Var name="max">{size.max}</Var> different models
          </T>
        )
      }
      triggerLook="role"
      triggerName={`${name}: ${[value, ...notes].filter((part) => part !== null).join(", ")}`}
      triggerDescribedBy={effortText === null ? undefined : id}
      disabled={!models.canChoose}
      trigger={
        <>
          <span>{name}</span>
          <span data-yoyo="role-value">
            {gone === null ? null : <small>{gone}</small>}
            {value === null ? <small>{notes[0]}</small> : shortLabel(value)}
            {effortText === null ? null : <small id={id}>{effortText}</small>}
          </span>
          <Origin
            origin={drafted.origin}
            layer={layer}
            isChanged={drafted.isChanged}
            text={notes.join(", ")}
          />
        </>
      }
    >
      {(close) => (
        <RolePopover
          {...props}
          isGroup={isGroup(role)}
          notes={notes}
          change={(change) => models.change((now) => changeRole(now, data, layer, role, change))}
          close={close}
        />
      )}
    </YoyoPopover>
  );
}
