import { T } from "gt-react";

import { YoyoButton } from "../ui/YoyoButton";

export function BackButton(props: { readonly onClick: () => void }) {
  return (
    <YoyoButton look="ghost" onClick={props.onClick}>
      <T>Back to conversations</T>
    </YoyoButton>
  );
}
