import type { HubItem } from "@t3tools/yoyo-link/hub";

import type { YoyoHubSummary } from "../connection/model";
import type { Delivery } from "../delivery/delivery";
import type { ModulePlace } from "../modulePlace";

/** What all revisions of an item share: `12` of `12:3`, `1-12` of `1-12:3`. */
export const numberOf = (version: string): string => version.slice(0, version.lastIndexOf(":"));

/** The option that the recommendation names, counted from 1 as in the bridge. */
export const recommendedOption = (
  _item: Pick<HubItem, "options" | "recommendation">,
): number | null => null;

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

/** Which page the hub shows. `kept` is the number of the item that was shown last. */
export const hubPage = (_input: {
  readonly hub: YoyoHubSummary;
  readonly place: Pick<ModulePlace, "item" | "request">;
  readonly kept: string | null;
  readonly deliveries: ReadonlyMap<string, Delivery>;
}): HubPage => ({ page: "unreadable" });
