import { createFileRoute } from "@tanstack/react-router";

import { YOYO_MODULES, type YoyoModule } from "../yoyo/shell/modules";
import { YoyoRoute, type YoyoRouteConnection } from "../yoyo/YoyoRoute";

// Temporary: the hook of the renderer session replaces it.
const connection: YoyoRouteConnection = {
  state: { status: "starting" },
  setPageOpen: () => {},
  askAgain: () => {},
  reconnect: () => {},
  refreshHub: () => {},
  enableInstruction: () => Promise.reject(new Error("The Yoyo session is not connected.")),
};

export const Route = createFileRoute("/_chat/yoyo")({
  validateSearch: (raw: Record<string, unknown>): { view: YoyoModule } => ({
    view: YOYO_MODULES.find((view) => view === raw.view) ?? "hub",
  }),
  component: () => <YoyoRoute connection={connection} />,
});
