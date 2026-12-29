import { T, useGT } from "gt-react";

import type { StrictPreview } from "../delivery/delivery";
import { GlassSlab } from "../ui/GlassSlab";
import { YoyoButton } from "../ui/YoyoButton";

const answerIn = ({ answer, item }: StrictPreview): string =>
  "text" in answer ? answer.text : (item.options[answer.option - 1] ?? "");

const takeFocus = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

/** The second look at an answer that can't be taken back. The focus is never on "Confirm". */
export function StrictConfirm(props: {
  readonly preview: StrictPreview;
  readonly canConfirm: boolean;
  readonly isBusy: boolean;
  readonly onBack: () => void;
  readonly onConfirm: () => void;
}) {
  const gt = useGT();
  return (
    <GlassSlab aura>
      <div
        ref={takeFocus}
        tabIndex={-1}
        role="group"
        aria-label={gt`Your answer`}
        data-yoyo="confirm"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          props.onBack();
        }}
      >
        <p>{answerIn(props.preview)}</p>
        <div data-yoyo="actions">
          <YoyoButton look="ghost" onClick={props.onBack}>
            <T context="Yoyo page: button that leads to the page before">Back</T>
          </YoyoButton>
          <YoyoButton
            look="primary"
            disabled={!props.canConfirm}
            aria-busy={props.isBusy}
            onClick={props.onConfirm}
          >
            <T context="Yoyo page: button that confirms an answer">Confirm</T>
          </YoyoButton>
        </div>
      </div>
    </GlassSlab>
  );
}
