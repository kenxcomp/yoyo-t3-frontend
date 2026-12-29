import { BRIDGE_TEXT_LIMIT } from "@t3tools/yoyo-link/hub";
import { T } from "gt-react";
import type { ReactNode } from "react";

/** The bridge counts characters, not UTF-16 units. */
const isTooLong = (text: string) => Array.from(text.trim()).length > BRIDGE_TEXT_LIMIT;

export const canSendText = (text: string) => text.trim() !== "" && !isTooLong(text);

/**
 * A sentence of the user with its button. Enter sends, except while an input method composes a
 * word. Shift and Enter make a new line.
 */
export function TextField(props: {
  readonly label: string;
  readonly placeholder?: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSend: () => void;
  readonly children: ReactNode;
}) {
  return (
    <>
      <div data-yoyo="say">
        <textarea
          rows={1}
          aria-label={props.label}
          placeholder={props.placeholder}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            // Safari and older Chromium end a composition with a key code of 229.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            props.onSend();
          }}
        />
        {props.children}
      </div>
      {isTooLong(props.value) ? (
        <p data-yoyo="say-note">
          <T>This is longer than 2,000 characters.</T>
        </p>
      ) : null}
    </>
  );
}
