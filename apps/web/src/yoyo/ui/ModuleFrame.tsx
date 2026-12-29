import "./module.css";
import "./parts.css";

import { createContext, type ReactNode, use, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const StatusSlot = createContext<HTMLElement | null>(null);

/**
 * The frame of a module. It has the one status region, which stays mounted while the pages inside
 * change, and it moves the focus to the title when `place` changes. A poll never changes `place`.
 */
export function ModuleFrame(props: { readonly place: string; readonly children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<HTMLElement | null>(null);
  const { place } = props;
  const lastPlace = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the focus and the scroll position belong to the document, and a new title exists only after the commit
  useEffect(() => {
    const isOpening = lastPlace.current === null;
    lastPlace.current = place;
    const page = frame.current?.closest('[data-yoyo~="page"]');
    const focused = document.activeElement;
    const isOutside = focused !== document.body && page?.contains(focused) !== true;
    if (isOpening && isOutside) return;
    page?.querySelector('[data-yoyo~="scroll"]')?.scrollTo(0, 0);
    focusTitle(frame.current);
  }, [place]);

  return (
    <StatusSlot value={status}>
      <div ref={frame} data-yoyo="frame">
        {props.children}
        <div ref={setStatus} role="status" data-yoyo="frame-status" />
      </div>
    </StatusSlot>
  );
}

function focusTitle(within: Element | null) {
  within?.querySelector<HTMLElement>('h1[data-yoyo~="title"]')?.focus({ preventScroll: true });
}

/** After a button that the user pressed has gone, the keyboard goes on from the title. */
export function keepFocusInModule() {
  // The button leaves with the next commit.
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    focusTitle(document.querySelector('[data-yoyo~="frame"]'));
  });
}

/** After a click that shows something else on the same page, the user goes on from its title. */
export function showTitle() {
  // What the click has changed is there with the next commit.
  requestAnimationFrame(() => {
    const frame = document.querySelector('[data-yoyo~="frame"]');
    frame?.closest('[data-yoyo~="scroll"]')?.scrollTo(0, 0);
    focusTitle(frame);
  });
}

/** What the state of the page is now. It is announced, and shown between the title and the rest. */
export function StatusText(props: { readonly children: ReactNode }) {
  const slot = use(StatusSlot);
  return slot === null ? null : createPortal(props.children, slot);
}

/** The heading of a page inside a module. It takes the focus after a jump. */
export function ModuleTitle(props: { readonly long?: boolean; readonly children: ReactNode }) {
  return (
    <h1 tabIndex={-1} data-yoyo="title" data-long={props.long === true ? "" : undefined}>
      {props.children}
    </h1>
  );
}
