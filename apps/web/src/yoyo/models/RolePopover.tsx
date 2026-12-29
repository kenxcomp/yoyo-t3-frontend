import {
  MODEL_LAYERS,
  type ModelChoice,
  type ModelLayer,
  type ModelRole,
  type ModelRoute,
} from "@t3tools/yoyo-link/models";
import { T, useGT, Var } from "gt-react";
import { useId, useState } from "react";

import { NotSelectable } from "../retry/MoreModels";
import { RadioGroup } from "../ui/RadioGroup";
import { YoyoButton } from "../ui/YoyoButton";
import { type DraftedRole, draftedRole, type RoleChange } from "./draft";
import { EffortChoice } from "./EffortChoice";
import { providerName, useLayerName, useRoleName } from "./modelCopy";
import { GROUP_SIZE, type RoleOrigin } from "./modelsView";
import { choiceOf, isSameModel, isSelectable, keptEffort } from "./routes";
import { commonEffort, type StagesProps } from "./Stages";

const FILTER_ABOVE = 12;

const OTHER_DESIGNER: Partial<Record<ModelRole, ModelRole>> = { UI_A: "UI_B", UI_B: "UI_A" };

const keyOf = ({ provider, model }: Pick<ModelRoute, "provider" | "model">) =>
  JSON.stringify([provider, model]);

const isLayer = (origin: RoleOrigin): origin is ModelLayer =>
  MODEL_LAYERS.some((layer) => layer === origin);

/** The models that a role can have. Every click changes the draft at once. */
export function RolePopover(
  props: StagesProps & {
    readonly role: ModelRole;
    readonly drafted: DraftedRole;
    readonly isGroup: boolean;
    /** Where the value comes from and how it stands. */
    readonly notes: ReadonlyArray<string>;
    readonly change: (change: RoleChange) => void;
    readonly close: () => void;
  },
) {
  const gt = useGT();
  const id = useId();
  const roleName = useRoleName();
  const layerName = useLayerName();
  const [filter, setFilter] = useState("");
  const { data, view, layer, models, role, drafted, change } = props;
  const { catalog } = data;
  const isOff = !models.canChoose;
  const routes = drafted.routes ?? [];
  const max = GROUP_SIZE[role]?.max ?? 1;
  const missing = (GROUP_SIZE[role]?.min ?? 1) - routes.length;
  const effort = commonEffort(routes);

  const other = OTHER_DESIGNER[role];
  const taken =
    other === undefined
      ? []
      : (draftedRole(models.draft, data, layer, view.roles[other]).routes ?? []);

  const isChosen = (choice: Pick<ModelRoute, "provider" | "model">) =>
    routes.some((route) => isSameModel(route, choice));
  const pick = (choice: ModelChoice) => {
    const route = {
      provider: choice.provider,
      model: choice.model,
      effort: keptEffort(choice, effort ?? ""),
    };
    if (!props.isGroup) change([route]);
    else change([...routes, route]);
  };

  const wanted = filter.trim().toLocaleLowerCase();
  const labels = catalog.map(({ label, model }) => label || model);
  const gone = routes.filter((route) => choiceOf(route, catalog) === null);
  const rows = [
    ...gone.map((route) => ({ route, choice: null, label: route.model })),
    ...catalog.map((choice) => ({
      route: choice,
      choice,
      label: choice.label || choice.model,
    })),
  ]
    .filter(({ route, label }) =>
      [label, route.model, providerName(route.provider)].some((text) =>
        text.toLocaleLowerCase().includes(wanted),
      ),
    )
    .map((row, index) => {
      const { choice, route, label } = row;
      const isTaken = !isChosen(route) && taken.some((used) => isSameModel(used, route));
      const isTwice = labels.filter((text) => text === label).length > 1;
      return {
        ...row,
        index,
        key: keyOf(route),
        isOff:
          !isChosen(route) &&
          (choice === null ||
            !isSelectable(choice) ||
            isTaken ||
            (props.isGroup && routes.length >= max)),
        note:
          choice === null ? (
            <small>
              <T>not available now</T>
            </small>
          ) : isTaken ? (
            <small>
              <T>Used by the other designer</T>
            </small>
          ) : isSelectable(choice) ? (
            isTwice ? (
              <small>{providerName(choice.provider)}</small>
            ) : null
          ) : (
            <NotSelectable access={choice.access} />
          ),
      };
    });

  const choices = routes.flatMap((route) => choiceOf(route, catalog) ?? []);
  const withEfforts = choices.filter(({ efforts }) => efforts.length > 0);
  const efforts = (withEfforts[0]?.efforts ?? []).filter((value) =>
    withEfforts.every((choice) => choice.efforts.includes(value)),
  );
  const chooseEffort = (value: string) =>
    change(
      routes.map((route) =>
        choiceOf(route, catalog)?.efforts.includes(value) === true
          ? { ...route, effort: value }
          : route,
      ),
    );

  return (
    <>
      {catalog.length > FILTER_ABOVE ? (
        <div data-yoyo="dialog-field dialog-search">
          <input
            aria-label={gt`Filter`}
            placeholder={gt`Filter`}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
      ) : null}
      {props.isGroup ? (
        <div role="group" aria-label={roleName(role)}>
          {rows.map((row) => (
            <button
              key={row.key}
              type="button"
              role="checkbox"
              aria-checked={isChosen(row.route)}
              aria-label={row.label}
              aria-describedby={row.note === null ? undefined : `${id}-${row.index}`}
              disabled={isOff || row.isOff}
              data-yoyo="choice"
              onClick={() => {
                if (isChosen(row.route)) {
                  change(routes.filter((route) => !isSameModel(route, row.route)));
                } else if (row.choice !== null) pick(row.choice);
              }}
            >
              <span data-yoyo="choice-dot" data-square="" />
              <span>{row.label}</span>
              <span id={`${id}-${row.index}`}>{row.note}</span>
            </button>
          ))}
        </div>
      ) : (
        <RadioGroup
          label={roleName(role)}
          look="choices"
          optionLook="choice"
          chosen={routes[0] === undefined ? null : keyOf(routes[0])}
          isDisabled={isOff}
          options={rows.map((row) => ({
            value: row.key,
            name: row.label,
            describedBy: row.note === null ? undefined : `${id}-${row.index}`,
            isDisabled: row.isOff,
            content: (
              <>
                <span data-yoyo="choice-dot" />
                <span>{row.label}</span>
                <span id={`${id}-${row.index}`}>{row.note}</span>
              </>
            ),
          }))}
          onChoose={(key) => {
            const choice = catalog.find((row) => keyOf(row) === key);
            if (choice !== undefined) pick(choice);
          }}
        />
      )}
      {efforts.length === 0 ? null : (
        <>
          <p data-yoyo="dialog-caption">
            <T>Thinking depth</T>
            {effort === null ? (
              <span>
                <T context="the thinking depths of several models">They differ</T>
              </span>
            ) : null}
          </p>
          <EffortChoice
            efforts={efforts}
            chosen={effort}
            isDisabled={isOff}
            onChoose={chooseEffort}
          />
        </>
      )}
      <div data-yoyo="dialog-foot">
        <span>
          {missing > 0 && props.isGroup ? (
            <T>
              Choose <Var name="count">{missing}</Var> more
            </T>
          ) : (
            [
              drafted.isOwn
                ? gt`Set in this layer`
                : isLayer(drafted.origin)
                  ? gt`Inherits from “${{ layer: layerName(drafted.origin) }}”`
                  : props.notes[0],
              ...props.notes.slice(1),
            ].join(", ")
          )}
        </span>
        {drafted.isOwn && layer !== "global" ? (
          <YoyoButton
            look="text"
            disabled={isOff}
            onClick={() => {
              change("inherit");
              props.close();
            }}
          >
            <T>Use inherited</T>
          </YoyoButton>
        ) : null}
      </div>
    </>
  );
}
