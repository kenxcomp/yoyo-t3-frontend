import { T, useMessages } from "gt-react";

import { MODULE_LABELS, type YoyoModule } from "../shell/modules";

/** Stands in for a module until its content exists. */
export function ModuleState(props: { readonly view: YoyoModule }) {
  const m = useMessages();
  return (
    <div data-yoyo="module enter">
      <h1 data-yoyo="title">{m(MODULE_LABELS[props.view])}</h1>
      <p data-yoyo="lead">
        <T>This part isn't built yet.</T>
      </p>
    </div>
  );
}
