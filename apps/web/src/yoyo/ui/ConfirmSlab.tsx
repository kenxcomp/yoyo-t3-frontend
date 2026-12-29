import type { ReactNode } from "react";

import { GlassSlab } from "./GlassSlab";
import { keepFocusInModule } from "./ModuleFrame";
import { YoyoButton } from "./YoyoButton";

const takeFocus = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

/** The second look at a click that can't be taken back. The focus never begins on `confirm`. */
export function ConfirmSlab(props: {
  readonly label?: string | undefined;
  readonly text: ReactNode;
  /** A choice that belongs to the question. */
  readonly choice?: ReactNode;
  readonly back: ReactNode;
  readonly confirm: ReactNode;
  readonly canConfirm: boolean;
  readonly isBusy?: boolean;
  readonly onBack: () => void;
  readonly onConfirm: () => void;
}) {
  const goBack = () => {
    props.onBack();
    keepFocusInModule();
  };
  return (
    <GlassSlab aura>
      <div
        ref={takeFocus}
        tabIndex={-1}
        role="group"
        aria-label={props.label}
        data-yoyo="confirm ask"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          goBack();
        }}
      >
        <div data-yoyo="ask-text">{props.text}</div>
        <div data-yoyo="ask-line">
          {props.choice}
          <div data-yoyo="actions">
            <YoyoButton look="ghost" onClick={goBack}>
              {props.back}
            </YoyoButton>
            <YoyoButton
              look="primary"
              disabled={!props.canConfirm}
              aria-busy={props.isBusy === true}
              onClick={props.onConfirm}
            >
              {props.confirm}
            </YoyoButton>
          </div>
        </div>
      </div>
    </GlassSlab>
  );
}
