import type { HubItem } from "@t3tools/yoyo-link/hub";
import { T, useGT } from "gt-react";

import { ChoiceList } from "../ui/ChoiceList";
import { GlassSlab } from "../ui/GlassSlab";
import { canSendText, TextField } from "../ui/TextField";
import { YoyoButton } from "../ui/YoyoButton";
import { recommendedOption } from "./hubView";

/** The possible answers of a question and the user's own words. */
export function AnswerForm(props: {
  readonly item: HubItem;
  readonly text: string;
  readonly option: number | null;
  readonly isBusy: boolean;
  /** The hub can't take this answer while it works. */
  readonly isBlocked: boolean;
  readonly onChange: (draft: { readonly text: string; readonly option: number | null }) => void;
  readonly onReply: () => void;
}) {
  const gt = useGT();
  const { item, text, option } = props;
  const recommended = recommendedOption(item);
  const hasText = text.trim() !== "";
  const canReply =
    !props.isBusy && !props.isBlocked && (hasText ? canSendText(text) : option !== null);
  const reply = () => {
    if (canReply) props.onReply();
  };
  return (
    <GlassSlab aura>
      {item.options.length === 0 ? null : (
        <ChoiceList
          label={gt`Possible answers`}
          choices={item.options.map((choice, index) => ({
            value: index + 1,
            text: choice,
            note: index + 1 === recommended ? gt`Recommended` : undefined,
          }))}
          chosen={hasText ? null : option}
          onChoose={(value) => props.onChange({ text: "", option: value })}
        />
      )}
      <TextField
        label={gt`Your answer`}
        placeholder={gt`Or just say it`}
        value={text}
        onChange={(value) => props.onChange({ text: value, option })}
        onSend={reply}
      >
        <YoyoButton look="primary" disabled={!canReply} aria-busy={props.isBusy} onClick={reply}>
          <T context="Yoyo page: button that sends the answer to a question">Reply</T>
        </YoyoButton>
      </TextField>
    </GlassSlab>
  );
}
