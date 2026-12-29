import type { ModelRole } from "@t3tools/yoyo-link/models";
import { T, useGT, Var } from "gt-react";
import { useId, useRef, useState } from "react";

import { useRemembered, windowMemory } from "../target/windowMemory";
import { Chevron } from "../ui/Chevron";
import { useNameList } from "../ui/useNameList";
import { YoyoButton } from "../ui/YoyoButton";
import { YoyoPopover } from "../ui/YoyoPopover";
import { applyPreset, presetRoles, presetSize } from "./draft";
import { useLayerName, useRoleName } from "./modelCopy";
import type { StagesProps } from "./Stages";

const NAME_LIMIT = 40;

const names = windowMemory("");

interface PresetsProps extends StagesProps {
  /** Of the checkout, also after a restart of the bridge. */
  readonly projectKey: string;
  /** Roles of the last preset with a model that is gone. */
  readonly onApplied: (skipped: ReadonlyArray<ModelRole>) => void;
}

/** Sets of models for all roles that the user has saved. */
export function Presets(props: PresetsProps) {
  const layerName = useLayerName();
  return (
    <YoyoPopover
      title={
        <T>
          Apply to “<Var name="layer">{layerName(props.layer)}</Var>”
        </T>
      }
      triggerLook="row presets"
      isQuiet
      trigger={
        <>
          <span data-yoyo="row-text">
            <T>Apply a preset</T>
          </span>
          <Chevron />
        </>
      }
    >
      {(close) => <Saved {...props} close={close} />}
    </YoyoPopover>
  );
}

function Saved(props: PresetsProps & { readonly close: () => void }) {
  const gt = useGT();
  const note = useId();
  const roleName = useRoleName();
  const list = useNameList();
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useRemembered(names, props.projectKey);
  // The names that the user has been asked about.
  const [replacing, setReplacing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const { data, view, layer, models } = props;
  const name = text.trim();
  const isKnown = Object.hasOwn(data.presets, name);
  const isAsking = isKnown && replacing === name;
  const made = presetRoles(models.draft, data, layer);
  const blockedBy = "blockedBy" in made ? made.blockedBy : [];
  const isTooLong = Array.from(name).length > NAME_LIMIT;
  const canSave = models.canChoose && "roles" in made && name !== "" && !isTooLong;

  const save = () => {
    if (!canSave || !("roles" in made)) return;
    if (isKnown && !isAsking) {
      setReplacing(name);
      return;
    }
    models.changePreset({ action: "preset.save", params: { name, roles: made.roles } }, () => {
      setText((now) => (now.trim() === name ? "" : now));
      setReplacing(null);
    });
  };
  const leaveQuestion = () => {
    setDeleting(null);
    field.current?.focus({ preventScroll: true });
  };

  return (
    <>
      {Object.entries(data.presets).map(([preset, roles]) =>
        deleting === preset ? (
          <div key={preset} role="group" aria-label={preset} data-yoyo="dialog-ask">
            <p>
              <T>
                Delete “<Var name="name">{preset}</Var>”?
              </T>
            </p>
            <button
              ref={(element) => element?.focus({ preventScroll: true })}
              type="button"
              data-yoyo="aside"
              onClick={leaveQuestion}
            >
              <T>Cancel</T>
            </button>
            <YoyoButton
              look="ghost"
              disabled={!models.canWrite}
              onClick={() => {
                models.changePreset(
                  { action: "preset.delete", params: { name: preset } },
                  () => {},
                );
                leaveQuestion();
              }}
            >
              <T context="removes a saved combination or preset">Delete</T>
            </YoyoButton>
          </div>
        ) : (
          <div key={preset} data-yoyo="dialog-line">
            <button
              type="button"
              data-yoyo="choice"
              data-plain=""
              disabled={!models.canChoose}
              onClick={() => {
                const { skipped } = applyPreset(models.draft, data, layer, roles);
                models.change((now) => applyPreset(now, data, layer, roles).draft);
                props.onApplied(skipped);
                props.close();
              }}
            >
              <span>{preset}</span>
              {view.hasCatalog ? (
                <small>
                  <T>
                    Changes <Var name="count">{presetSize(models.draft, data, layer, roles)}</Var>
                  </T>
                </small>
              ) : null}
            </button>
            <button
              type="button"
              data-yoyo="aside"
              aria-label={gt`Delete preset ${{ name: preset }}`}
              disabled={!models.canWrite}
              onClick={() => setDeleting(preset)}
            >
              <T context="removes a saved combination or preset">Delete</T>
            </button>
          </div>
        ),
      )}
      <form
        data-yoyo="dialog-field"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          ref={field}
          aria-label={gt`Name of the preset`}
          placeholder={gt`Save the current settings as a preset`}
          maxLength={NAME_LIMIT}
          value={text}
          onChange={(event) => {
            const next = event.target.value;
            setText(() => next);
          }}
        />
        <YoyoButton
          look="ghost"
          type="submit"
          disabled={!canSave}
          aria-describedby={isAsking ? note : undefined}
        >
          {isAsking ? (
            <T context="overwrites what is saved under this name">Replace</T>
          ) : (
            <T context="Yoyo page: keeps what was typed">Save</T>
          )}
        </YoyoButton>
      </form>
      {isAsking ? (
        <p id={note} data-yoyo="dialog-note">
          <T>
            Replace “<Var>{name}</Var>”?
          </T>
        </p>
      ) : null}
      {name !== "" && view.hasCatalog && blockedBy.length > 0 ? (
        <p data-yoyo="dialog-note">
          <T>
            First replace what isn't available:{" "}
            <Var name="roles">{list(blockedBy.map(roleName))}</Var>
          </T>
        </p>
      ) : null}
    </>
  );
}

/** What the last preset could not change. */
export function SkippedNote(props: { readonly roles: ReadonlyArray<ModelRole> }) {
  const roleName = useRoleName();
  const list = useNameList();
  return (
    <p>
      <T>
        Left out, no longer available: <Var>{list(props.roles.map(roleName))}</Var>
      </T>
    </p>
  );
}
