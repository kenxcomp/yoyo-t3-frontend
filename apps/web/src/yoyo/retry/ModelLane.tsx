import type { ModelChoice } from "@t3tools/yoyo-link/models";
import { T, useGT, Var } from "gt-react";

import { EffortChoice } from "../models/EffortChoice";
import { useEffortName } from "../models/modelCopy";
import { YoyoPopover } from "../ui/YoyoPopover";
import type { Model, Picks } from "./picks";

/** One model that can try again. `choice` is null if it is not in the catalog any more. */
export function ModelLane(props: {
  readonly model: Model;
  readonly choice: ModelChoice | null;
  readonly picks: Picks;
}) {
  const gt = useGT();
  const nameOf = useEffortName();
  const { model, choice, picks } = props;
  const isPicked = picks.isPicked(model);
  const value = picks.effortOf(model);
  const effort = nameOf(value);
  return (
    <div data-yoyo="pick-lane">
      <button
        type="button"
        role="checkbox"
        aria-checked={isPicked}
        disabled={!isPicked && (picks.isFull || choice === null)}
        data-yoyo="lane"
        data-quiet={isPicked ? undefined : ""}
        onClick={() => picks.toggle(model)}
      >
        <span data-yoyo="choice-dot" data-square="" />
        <span>
          {model.label}
          {choice === null ? (
            <small>
              {" "}
              <T>not available now</T>
            </small>
          ) : null}
        </span>
      </button>
      {choice === null || choice.efforts.length === 0 ? null : (
        <YoyoPopover
          title={
            <T>
              Thinking depth of <Var>{model.label}</Var>
            </T>
          }
          trigger={effort}
          triggerName={gt`Thinking depth of ${{ model: model.label }}: ${{ effort }}`}
          triggerLook="aside"
        >
          {() => (
            <EffortChoice
              efforts={choice.efforts}
              chosen={value}
              onChoose={(next) => picks.chooseEffort(model, next)}
            />
          )}
        </YoyoPopover>
      )}
    </div>
  );
}
