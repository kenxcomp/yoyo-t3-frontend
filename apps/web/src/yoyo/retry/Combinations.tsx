import type { ModelChoice, ModelRoute } from "@t3tools/yoyo-link/models";
import type { RetryCombo } from "@t3tools/yoyo-link/retry";
import { T, useGT, Var } from "gt-react";
import { useId, useState } from "react";

import { YoyoButton } from "../ui/YoyoButton";
import { YoyoPopover } from "../ui/YoyoPopover";
import type { RetryPageProps } from "./RetryModule";
import { useRetryForm } from "./retryMemory";
import { COMBO_NAME_LIMIT, comboNameState, type PickedModel, useableCombo } from "./retryView";
import { ModelCount } from "./SessionLists";

interface CombinationsProps extends RetryPageProps {
  readonly catalog: ReadonlyArray<ModelChoice>;
  /** What is picked now. */
  readonly routes: ReadonlyArray<ModelRoute>;
  readonly onUse: (
    picked: ReadonlyArray<PickedModel>,
    /** Models that are not available any more. */
    missing: ReadonlyArray<string>,
  ) => void;
}

/** Sets of models that the user has saved. */
export function Combinations(props: CombinationsProps) {
  return (
    <YoyoPopover
      title={<T>Combinations</T>}
      trigger={<T>Combinations</T>}
      triggerLook="text push"
      align="end"
    >
      {(close) => <Saved {...props} close={close} />}
    </YoyoPopover>
  );
}

function Saved(props: CombinationsProps & { readonly close: () => void }) {
  const gt = useGT();
  const question = useId();
  const { data, conversation, retryWrites: writes, routes, catalog } = props;
  const [form, change] = useRetryForm(conversation.threadId);
  // The name that the user has been asked about.
  const [asked, setAsked] = useState<string | null>(null);
  const name = form.comboName.trim();
  const state = comboNameState(name, data.combos);
  const isAsking = asked === name && state === "replaces";
  const canSave = writes.canWrite && routes.length > 0 && (state === "ok" || state === "replaces");
  const use = (combo: RetryCombo) => {
    const { picked, missing } = useableCombo(combo, catalog);
    props.onUse(picked, missing);
    props.close();
  };
  const save = () => {
    if (!canSave) return;
    if (state === "replaces" && !isAsking) {
      setAsked(name);
      return;
    }
    writes.change({ action: "combo.save", params: { name, routes } }, ({ status }) => {
      if (status === "done") change({ comboName: "" });
      setAsked(null);
    });
  };
  return (
    <>
      {data.combos.map((combo) => (
        <div key={combo.name} data-yoyo="dialog-line">
          <button
            type="button"
            data-yoyo="choice"
            data-plain=""
            disabled={catalog.length === 0}
            onClick={() => use(combo)}
          >
            <span>{combo.name}</span>
            <small>
              <ModelCount count={combo.routes.length} />
            </small>
          </button>
          <button
            type="button"
            data-yoyo="aside"
            aria-label={gt`Delete combination ${{ name: combo.name }}`}
            disabled={!writes.canWrite}
            onClick={() => writes.change({ action: "combo.delete", params: { name: combo.name } })}
          >
            <T context="removes a saved combination or preset">Delete</T>
          </button>
        </div>
      ))}
      <form
        data-yoyo="dialog-field"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          aria-label={gt`Name of the combination`}
          placeholder={gt`Save the picked models as a combination`}
          maxLength={COMBO_NAME_LIMIT}
          value={form.comboName}
          onChange={(event) => change({ comboName: event.target.value })}
        />
        <YoyoButton
          look="ghost"
          type="submit"
          disabled={!canSave}
          aria-describedby={isAsking ? question : undefined}
        >
          {isAsking ? (
            <T context="overwrites what is saved under this name">Replace</T>
          ) : (
            <T context="Yoyo page: keeps what was typed">Save</T>
          )}
        </YoyoButton>
      </form>
      {isAsking ? (
        <p id={question} data-yoyo="dialog-note">
          <T>
            Replace “<Var>{name}</Var>”?
          </T>
        </p>
      ) : null}
      {state === "full" ? (
        <p data-yoyo="dialog-note">
          <T>20 combinations at most. Delete one first.</T>
        </p>
      ) : null}
    </>
  );
}
