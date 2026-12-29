import { MODEL_LAYERS, MODEL_ROLES, type BridgeModels } from "@t3tools/yoyo-link/models";
import { expect, it } from "vite-plus/test";

import { choice, recordedModels, route } from "../testkit/businessPages";
import { modelsView } from "./modelsView";

it.each(MODEL_LAYERS)(
  "YM-01 uses the %s read for every role without exposing inner values as global ones",
  (layer) => {
    const index = MODEL_LAYERS.indexOf(layer);
    const data: BridgeModels = {
      ...recordedModels,
      catalogStatus: "ok",
      catalog: ["global", "project", "thread", "task", "plugin", "default"].map((model) =>
        choice(model),
      ),
      layers: {
        global: { HOST: route("global") },
        project: { BLUE: route("project") },
        thread: { RED: route("thread") },
        task: { JUDGE: route("task") },
      },
      effective: Object.fromEntries(
        MODEL_ROLES.map((role) => {
          const origin =
            role === "HOST"
              ? index === 0
                ? "plugin"
                : "global"
              : role === "BLUE" && index >= 1
                ? "project"
                : role === "RED" && index >= 2
                  ? "thread"
                  : role === "JUDGE" && index >= 3
                    ? "task"
                    : role === "PLAN_REVIEWER"
                      ? "plugin"
                      : role === "CR_REVIEWER" && index === 0
                        ? "project"
                        : "default";
          return [
            role,
            {
              origin,
              value: route(origin),
              managed: role === "BLUE" || role === "CR_REVIEWER",
              available: true,
            },
          ];
        }),
      ),
    };
    const view = modelsView(data, layer);
    expect(view).not.toBeNull();
    expect(Object.keys(view!.roles).toSorted()).toEqual([...MODEL_ROLES].toSorted());
    for (const role of MODEL_ROLES) {
      const effective = data.effective[role]!;
      const isOwn = data.layers[layer][role] !== undefined;
      const origin =
        layer === "global" && isOwn
          ? "global"
          : layer === "global" && effective.origin !== "default"
            ? "elsewhere"
            : effective.origin;
      expect(view!.roles[role]).toMatchObject({
        role,
        origin,
        isOwn,
        isManaged: effective.origin === layer && effective.managed,
        routes: origin === "elsewhere" ? [] : [route(origin)],
      });
    }
    expect(modelsView({ ...data, effective: {} }, layer)).toBeNull();
  },
);
