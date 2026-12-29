import type { HubItem } from "@t3tools/yoyo-link/hub";

import { isHubFirstUse, type YoyoHubSummary } from "../connection/model";
import { type Delivery, deliveryKey } from "../delivery/delivery";
import type { ModulePlace } from "../modulePlace";

/** What all revisions of an item share: `12` of `12:3`, `1-12` of `1-12:3`. */
export const numberOf = (version: string): string => version.slice(0, version.lastIndexOf(":"));

/** The hub's own label of a version: `#12`, or `#12 r2` from the second revision on. */
export const labelOf = (version: string): string => {
  const revision = version.slice(version.lastIndexOf(":") + 1);
  return `#${numberOf(version)}${revision === "1" ? "" : ` r${revision}`}`;
};

export const splitSummary = (
  summary: string,
): { readonly title: string; readonly rest: string } => {
  const [title = "", ...rest] = summary.trim().split(/\r\n|\r|\n/);
  return { title: title.trim(), rest: rest.join("\n").trim() };
};

const AFTER_OPTION = /^[^\S\r\n\u2028\u2029]*(?:$|[\r\n\u2028\u2029]|\p{P})/u;

/** The option that the recommendation names, counted from 1 as in the bridge. */
export const recommendedOption = (
  item: Pick<HubItem, "options" | "recommendation">,
): number | null => {
  const said = item.recommendation?.trim() ?? "";
  const named = item.options.flatMap((option, index) => {
    const text = option.trim();
    return text !== "" && said.startsWith(text) ? [{ number: index + 1, text }] : [];
  });
  const only = named.length === 1 ? named[0] : undefined;
  return only !== undefined && AFTER_OPTION.test(said.slice(only.text.length)) ? only.number : null;
};

/** The open items in the order of the hub. */
export const openItems = (hub: YoyoHubSummary): ReadonlyArray<HubItem> =>
  hub.data === null ? [] : [...(hub.data.active ? [hub.data.active] : []), ...hub.data.queue];

/**
 * The hub has an answer that the page did not send, or that came after the last one of the page.
 * Nothing of an attempt that has ended is still on its way.
 */
export const isPassedOn = (
  item: Pick<HubItem, "pendingReply">,
  delivery: Pick<Delivery, "phase"> | null,
): boolean => {
  const phase = delivery?.phase;
  return (
    item.pendingReply !== null &&
    (phase === undefined ||
      phase.status === "not_sent" ||
      phase.status === "refused_now" ||
      phase.status === "not_recorded" ||
      (phase.status === "unknown" && phase.canEnterAgain))
  );
};

/** How far an answer is. Null if the item still waits for one. Only the hub's record is an end. */
export const answerProgress = (
  item: HubItem,
  deliveries: ReadonlyMap<string, Delivery>,
): "sending" | "unclear" | "sent" | "recorded" | null => {
  const phase = deliveries.get(deliveryKey.answer(item))?.phase;
  switch (phase?.status) {
    case "sending":
    case "recorded":
      return phase.status;
    case "waiting":
    case "slow":
      return "sent";
    case "unknown":
      // T3 doesn't have the message, or can't say, so the answer can be entered again.
      if (!phase.canEnterAgain && item.pendingReply === null) return "unclear";
  }
  return item.pendingReply === null ? null : "sent";
};

export type HubPage =
  | {
      readonly page: "item";
      readonly item: HubItem;
      /** The other open items, in the order of the hub. */
      readonly others: ReadonlyArray<HubItem>;
    }
  | { readonly page: "loading" | "quiet" | "request" | "never" | "retired" | "unreadable" }
  /** No open item is known, but a part of the lists is missing. */
  | { readonly page: "incomplete" };

const UNREADABLE: ReadonlySet<YoyoHubSummary["status"]> = new Set([
  "damaged",
  "busy",
  "error",
  "conflict",
  "uncertain",
]);

export const isUnreadable = (status: YoyoHubSummary["status"]): boolean => UNREADABLE.has(status);

/** Which page the hub shows. `kept` is the number of the item that was shown last. */
export const hubPage = ({
  hub,
  place,
  kept,
  deliveries,
}: {
  readonly hub: YoyoHubSummary;
  readonly place: Pick<ModulePlace, "item" | "request">;
  readonly kept: string | null;
  readonly deliveries: ReadonlyMap<string, Delivery>;
}): HubPage => {
  if (hub.status === "pending") return { page: "loading" };
  if (isUnreadable(hub.status) || hub.data === null) return { page: "unreadable" };
  if (isHubFirstUse(hub)) return { page: "never" };
  if (hub.registration === "retired") return { page: "retired" };
  if (hub.registration !== "active") return { page: "unreadable" };
  if (place.request) return { page: "request" };

  const items = openItems(hub);
  const waits = (item: HubItem) => answerProgress(item, deliveries) === null;
  const isRecorded = (item: HubItem) =>
    deliveries.get(deliveryKey.answer(item))?.phase.status === "recorded";
  const wanted = place.item === null ? null : numberOf(place.item);
  const { active } = hub.data;
  const item =
    items.find((candidate) => numberOf(candidate.version) === wanted) ??
    items.find((candidate) => numberOf(candidate.version) === kept && !isRecorded(candidate)) ??
    (active !== null && (waits(active) || !items.some(waits)) ? active : undefined) ??
    items.find(waits) ??
    items[0];
  if (item === undefined) return { page: hub.complete ? "quiet" : "incomplete" };
  return { page: "item", item, others: items.filter((other) => other !== item) };
};
