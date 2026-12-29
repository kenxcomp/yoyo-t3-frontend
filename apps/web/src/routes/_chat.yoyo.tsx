import { createFileRoute } from "@tanstack/react-router";

import { useYoyoSession } from "../yoyo/connection/runtime";
import { parseYoyoSearch } from "../yoyo/modulePlaceSearch";
import { YoyoRoute } from "../yoyo/YoyoRoute";

function YoyoRouteView() {
  return <YoyoRoute connection={useYoyoSession()} />;
}

export const Route = createFileRoute("/_chat/yoyo")({
  validateSearch: parseYoyoSearch,
  component: YoyoRouteView,
});
