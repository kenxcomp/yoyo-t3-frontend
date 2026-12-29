import { useGT } from "gt-react";

import { Segmented } from "../ui/RadioGroup";
import { useEffortName } from "./modelCopy";

/** The thinking depths that a model has. Nothing is chosen while the members of a group differ. */
export function EffortChoice(props: {
  readonly efforts: ReadonlyArray<string>;
  readonly chosen: string | null;
  readonly onChoose: (effort: string) => void;
  readonly isDisabled?: boolean;
}) {
  const gt = useGT();
  const nameOf = useEffortName();
  return (
    <Segmented
      isWide
      label={gt`Thinking depth`}
      options={props.efforts.map((effort) => ({ value: effort, content: nameOf(effort) }))}
      chosen={props.chosen}
      onChoose={props.onChoose}
      isDisabled={props.isDisabled === true}
    />
  );
}
