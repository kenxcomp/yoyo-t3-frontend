import { useRef, useState } from "react";

import { keepFocusInModule } from "../ui/ModuleFrame";
import type { WriteModule, WriteOutcome, WriteRequest } from "../writes/write";
import type { TargetContext } from "./targetContext";
import { useRemembered, windowMemory } from "./windowMemory";

type AfterWrite = (outcome: WriteOutcome) => void | Promise<void>;

/** What a click still has to do on the page once its lost answer is known, by module. */
const unsettled = windowMemory<{ readonly after: AfterWrite } | null>(null);

/** Conversations that the bridge has refused as Dispatchers, with the way to their lead. */
const dispatchers = windowMemory<{ readonly link: string | null } | null>(null);

/** The control that was used gets the focus back, because it was off while the write was open. */
const restoreFocus = (before: Element | null) =>
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    if (document.activeElement === document.body) keepFocusInModule();
  });

/** One click is one write. It also tells how the last click of this page has ended. */
export function useWrite(
  module: WriteModule,
  context: Pick<TargetContext, "writes" | "targetActions" | "shown">,
) {
  const { writes, targetActions } = context;
  const [isRunning, setRunning] = useState(false);
  // Two events can come before the page is drawn again.
  const running = useRef(false);
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null);
  const [pending, keep] = useRemembered(unsettled, module);
  const conversation = context.shown?.conversation?.threadId ?? "";
  // A Dispatcher may retry, so what the other modules were told says nothing about a retry.
  const asker = JSON.stringify([module === "retry", conversation]);
  const [dispatcher, setDispatcher] = useRemembered(dispatchers, asker);

  /** Runs one request of the page. A second one in that time does nothing. */
  const run = async <Result>(ask: () => Promise<Result>): Promise<Result | null> => {
    if (running.current) return null;
    running.current = true;
    const before = document.activeElement;
    setRunning(true);
    setOutcome(null);
    let result: Result | null;
    try {
      result = await ask();
    } catch {
      result = null;
    }
    running.current = false;
    setRunning(false);
    restoreFocus(before);
    return result;
  };

  const report = (result: WriteOutcome) => {
    setOutcome(result);
    if (result.status === "dispatcher") setDispatcher(() => ({ link: result.link }));
  };

  const settle = async (ended: WriteOutcome | null, after: AfterWrite | undefined) => {
    const result = ended ?? ({ status: "unknown" } as const);
    report(result);
    if (result.status === "unknown") keep((now) => (after === undefined ? now : { after }));
    else {
      keep(() => null);
      await after?.(result);
    }
  };

  return {
    /** Nothing that writes may be clicked. */
    isBusy: isRunning || writes.has(module),
    open: writes.get(module),
    outcome,
    clear: () => setOutcome(null),
    run,
    /** Shows how a request of `run` has ended. */
    report,
    /** `after` hears how it has ended, also if only a later look can tell. It is part of the click. */
    write: (request: WriteRequest, after?: AfterWrite) =>
      void run(async () => settle(await targetActions.write(request).catch(() => null), after)),
    lookAgain: () =>
      void run(async () =>
        settle(await targetActions.lookAtWrite(module).catch(() => null), pending?.after),
      ),
    /** The shown conversation was refused as a Dispatcher. */
    dispatcher,
  };
}

export type Writing = ReturnType<typeof useWrite>;
