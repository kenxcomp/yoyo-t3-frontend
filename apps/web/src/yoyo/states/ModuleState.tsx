import { T, useMessages } from "gt-react";

import type { YoyoHubSummary } from "../connection/model";
import { MODULE_LABELS, type YoyoModule } from "../shell/modules";

/** `never` reaches this page only with a status that does not count as first use. */
const isHubUnreadable = (hub: YoyoHubSummary) =>
  hub.registration === null ||
  hub.registration === "never" ||
  hub.status === "damaged" ||
  hub.status === "busy" ||
  hub.status === "error";

/** Stands in for a module until its content exists. */
export function ModuleState(props: { readonly view: YoyoModule; readonly hub: YoyoHubSummary }) {
  const m = useMessages();
  return (
    <div data-yoyo="module enter">
      <h1 data-yoyo="title">{m(MODULE_LABELS[props.view])}</h1>
      {props.view === "hub" && isHubUnreadable(props.hub) ? (
        <p data-yoyo="lead">
          <T>The hub can't be read right now.</T>
        </p>
      ) : null}
      <p data-yoyo="lead">
        <T>This part isn't built yet.</T>
      </p>
    </div>
  );
}
