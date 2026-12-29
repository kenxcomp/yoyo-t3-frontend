import type { ReactNode } from "react";

/** On or off. It shows `checked` and never a state of its own. */
export function Switch(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** In small quiet text. */
  readonly quiet?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      disabled={props.disabled}
      data-yoyo="switch"
      data-quiet={props.quiet === true ? "" : undefined}
      onClick={() => props.onChange(!props.checked)}
    >
      <span data-yoyo="switch-track" />
      {props.children}
    </button>
  );
}
