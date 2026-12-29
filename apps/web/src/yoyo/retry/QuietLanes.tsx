import { useElementWidth } from "../ui/useElementWidth";
import { Lanes } from "./Lanes";
import { ROUNDS_SHOWN } from "./retryView";

const NOTHING_SAVED = Array.from({ length: ROUNDS_SHOWN }, () => false);

/** The drawing of a page without a round. */
export function QuietLanes(props: { readonly label?: string }) {
  const [ref, width] = useElementWidth();
  return (
    <div ref={ref} data-yoyo="quiet-lanes">
      {width > 0 ? (
        <Lanes width={width} rounds={NOTHING_SAVED} selection={null} label={props.label} />
      ) : null}
    </div>
  );
}
