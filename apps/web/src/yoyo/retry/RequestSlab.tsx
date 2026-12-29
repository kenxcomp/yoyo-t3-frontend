import { Plural, T, useGT, Var } from "gt-react";
import { useId } from "react";

import { GlassSlab } from "../ui/GlassSlab";
import { YoyoButton } from "../ui/YoyoButton";

/** The exact request of the new conversations, and the button that starts them. */
export function RequestSlab(props: {
  readonly request: string;
  readonly onRequest: (text: string) => void;
  readonly hasAttachments: boolean;
  readonly extra: string;
  readonly onExtra: (text: string) => void;
  /** Of picked models. */
  readonly count: number;
  readonly isReady: boolean;
  readonly isBusy: boolean;
  readonly onSend: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const { count } = props;
  return (
    <GlassSlab aura>
      <div data-yoyo="request">
        <label htmlFor={id}>
          <T>What should be done again</T>
        </label>
        <textarea
          id={id}
          rows={2}
          value={props.request}
          onChange={(event) => props.onRequest(event.target.value)}
        />
        {props.hasAttachments ? (
          <p>
            <T>Images and files are not taken along.</T>
          </p>
        ) : null}
      </div>
      <div data-yoyo="say">
        <textarea
          rows={1}
          aria-label={gt`Anything to add? Optional`}
          placeholder={gt`Anything to add? Optional`}
          value={props.extra}
          onChange={(event) => props.onExtra(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            // Safari and older Chromium end a composition with a key code of 229.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            props.onSend();
          }}
        />
        <YoyoButton
          look="primary"
          disabled={!props.isReady}
          aria-busy={props.isBusy}
          onClick={props.onSend}
        >
          {count === 0 ? (
            <T>Choose a model first</T>
          ) : props.request.trim() === "" ? (
            <T>Write what should be done</T>
          ) : (
            <T>
              <Plural n={count} one={<>Retry with 1 model</>}>
                Retry with <Var>{count}</Var> models
              </Plural>
            </T>
          )}
        </YoyoButton>
      </div>
    </GlassSlab>
  );
}
