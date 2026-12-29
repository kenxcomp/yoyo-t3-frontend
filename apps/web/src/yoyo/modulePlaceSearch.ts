import { MODULE_START, type ModulePlace } from "./modulePlace";
import { YOYO_MODULES, type YoyoModule } from "./shell/modules";

/** The search parameters of `/yoyo`. Empty ones are not in the URL. */
export interface YoyoSearch {
  readonly view: YoyoModule;
  readonly item?: string;
  readonly request?: "new";
  readonly group?: string;
  readonly task?: string;
  readonly wrap?: 1;
  readonly thread?: string;
  readonly part?: string;
}

/** `N:R`, or `G-N:R` for an item of a later hub. */
const ITEM_VERSION = /^(?:\d+-)?\d+:\d+$/;

/** The parts of these modules. A value that is not here shows the start of the module. */
const PARTS: Partial<Record<YoyoModule, RegExp>> = {
  review: /^(?:(?:rules|patrol|mine)(?::.+)?|session:.+)$/,
  retry: /^(?:new|pick|session:.+)$/,
  models: /^(?:global|project|thread|task)$/,
};

/** An ID can look like a number, and the router then reads it as one. */
const textOf = (value: unknown): string | null => {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && text.trim() !== "" ? text : null;
};

export const yoyoSearch = (
  view: YoyoModule,
  { item, request, group, task, wrap, thread, part }: Partial<ModulePlace> = {},
): YoyoSearch => {
  if (view === "hub") {
    if (request === true) return { view, request: "new" };
    return { view, ...(item == null ? {} : { item }) };
  }
  if (view !== "groups") {
    return {
      view,
      ...(thread == null ? {} : { thread }),
      // A task belongs to the group of a conversation.
      ...(view !== "models" || thread == null || task == null ? {} : { task }),
      ...(part == null || PARTS[view]?.test(part) !== true ? {} : { part }),
    };
  }
  return {
    view,
    ...(group == null ? {} : { group }),
    // A task ID is unique only inside its group.
    ...(group == null || task == null ? {} : { task }),
    ...(wrap === true ? { wrap: 1 } : {}),
  };
};

/** Reads the search of the URL. An invalid value is dropped. */
export const parseYoyoSearch = (raw: Record<string, unknown>): YoyoSearch => {
  const item = textOf(raw.item);
  return yoyoSearch(YOYO_MODULES.find((view) => view === raw.view) ?? "hub", {
    item: item !== null && ITEM_VERSION.test(item) ? item : null,
    request: raw.request === "new",
    group: textOf(raw.group),
    task: textOf(raw.task),
    wrap: raw.wrap === 1 || raw.wrap === "1",
    thread: textOf(raw.thread),
    part: textOf(raw.part),
  });
};

export const placeOfSearch = ({
  item,
  request,
  group,
  task,
  wrap,
  thread,
  part,
}: YoyoSearch): ModulePlace => ({
  ...MODULE_START,
  item: item ?? null,
  request: request === "new",
  group: group ?? null,
  task: task ?? null,
  wrap: wrap === 1,
  thread: thread ?? null,
  part: part ?? null,
});
