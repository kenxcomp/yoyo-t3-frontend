import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import type { Delivery } from "../delivery/delivery";
import { StatusText } from "../ui/ModuleFrame";
import { labelOf } from "./hubView";

const VISIBLE_FOR_MS = 4_000;

/** The answers that a toast has named. The page can close and open again after that. */
const announced = new WeakSet<Delivery>();

/** Says once that the hub has recorded an answer of this window. */
export function RecordedToast(props: { readonly deliveries: ReadonlyMap<string, Delivery> }) {
  const gt = useGT();
  const [done, setDone] = useState<ReadonlySet<Delivery>>(
    () => new Set([...props.deliveries.values()].filter((delivery) => announced.has(delivery))),
  );
  // After a reload a row has no text. Its answer was recorded long ago.
  const latest = [...props.deliveries.values()].findLast(
    (delivery) =>
      delivery.kind === "answer" &&
      delivery.phase.status === "recorded" &&
      delivery.text !== null &&
      !done.has(delivery),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer takes the toast away
  useEffect(() => {
    if (latest === undefined) return;
    announced.add(latest);
    const timer = setTimeout(
      () => setDone((before) => new Set(before).add(latest)),
      VISIBLE_FOR_MS,
    );
    return () => clearTimeout(timer);
  }, [latest]);

  if (latest === undefined || !("item" in latest.about)) return null;
  return (
    <StatusText>
      <div data-yoyo="toast glass">
        {gt`Answer to ${{ label: labelOf(latest.about.item) }} recorded`}
      </div>
    </StatusText>
  );
}
