import { createFileRoute } from "@tanstack/react-router";

import { useYoyoSession } from "../yoyo/connection/runtime";
import { YOYO_MODULES, type YoyoModule } from "../yoyo/shell/modules";
import { YoyoRoute } from "../yoyo/YoyoRoute";

function YoyoRouteView() {
  const { state, actions } = useYoyoSession();
  return <YoyoRoute connection={{ state, ...actions }} />;
}

export const Route = createFileRoute("/_chat/yoyo")({
  validateSearch: (raw: Record<string, unknown>): { view: YoyoModule } => ({
    view: YOYO_MODULES.find((view) => view === raw.view) ?? "hub",
  }),
  component: YoyoRouteView,
});
