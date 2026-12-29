import { msg, type Msg } from "gt-react";

export { YOYO_NAME } from "../brand/brand";

export const YOYO_MODULES = ["hub", "groups", "review", "retry", "models"] as const;
export type YoyoModule = (typeof YOYO_MODULES)[number];

export const MODULE_LABELS: Record<YoyoModule, string | Msg> = {
  hub: msg({ context: "Yoyo page: collects the messages of all projects" })`Hub`,
  groups: msg({ context: "Yoyo page: groups of tasks" })`Groups`,
  review: msg({ context: "Yoyo page: look through past decisions" })`Review`,
  retry: msg({ context: "Yoyo page: run a step again with other models" })`Retry`,
  models: msg({ context: "Yoyo page: which model does which step" })`Models`,
};
