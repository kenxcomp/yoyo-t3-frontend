import type { AdoptionStep, BridgeAdoptionPreparation } from "@t3tools/yoyo-link/retry";
import { useRef, useState } from "react";

import { keepFocusInModule } from "../ui/ModuleFrame";
import { type AdoptionLook, type AdoptionParams, changesCode } from "../writes/write";
import type { SessionPageProps } from "./RetryModule";

interface Look {
  readonly params: AdoptionParams;
  /** Null while it is prepared again. */
  readonly prepared: BridgeAdoptionPreparation | null;
  /** Why it was prepared again. */
  readonly note: "unconfirmed" | "changed" | null;
}

/** The two clicks of an adoption step: what will happen, and then exactly that. */
export function useAdoption(props: SessionPageProps) {
  const { session, conversation, shown, view, targetActions, retryWrites } = props;
  const { writing } = retryWrites;
  const { sessionId } = session;
  const [look, setLook] = useState<Look | null>(null);
  /** Only the answer of the last request may change the page. */
  const last = useRef(0);
  const canAsk = (kind: AdoptionStep) =>
    retryWrites.canWrite && !(changesCode(kind) && conversation.isWorking);
  const { instanceId } = view;
  const target = {
    module: "retry",
    checkoutId: shown.project.checkoutId,
    threadId: conversation.threadId,
  } as const;

  const prepare = async (params: AdoptionParams, note: Look["note"]) => {
    last.current += 1;
    const own = last.current;
    const result: AdoptionLook = await targetActions
      .prepareAdoption({ instanceId, target, params })
      .catch(() => ({ status: "not_now" }) as const);
    if (last.current !== own) return;
    if (result.status === "prepared") {
      setLook({ params, prepared: result.prepared, note });
      return;
    }
    // Nothing of an older preview can be confirmed.
    setLook(null);
    writing.report(result);
  };

  return {
    look,
    canAsk,
    /** The shown preview can still be asked for in another way. */
    canChange: retryWrites.canWrite && look !== null && look.prepared !== null,
    canConfirm: look !== null && look.prepared !== null && canAsk(look.params.kind),
    ask: (params: AdoptionParams) => void writing.run(() => prepare(params, null)),
    /** Another choice is another adoption, so the shown preview goes. */
    keepOthers: (keepOthers: boolean) => {
      if (look === null) return;
      const params = { ...look.params, keepOthers };
      void writing.run(() => {
        setLook({ params, prepared: null, note: null });
        return prepare(params, null);
      });
    },
    back: () => {
      last.current += 1;
      setLook(null);
      keepFocusInModule();
    },
    confirm: () => {
      if (look === null || look.prepared === null) return;
      const { params, prepared } = look;
      last.current += 1;
      const own = last.current;
      writing.write(
        {
          module: "retry",
          instanceId,
          target,
          change: { action: "adopt.confirm", params, prepared },
        },
        async ({ status }) => {
          if (last.current !== own) return;
          if (status !== "unconfirmed" && status !== "changed") {
            setLook(null);
            return;
          }
          writing.clear();
          setLook({ params, prepared: null, note: status });
          await prepare(params, status);
        },
      );
    },
    stepOf: (kind: Exclude<AdoptionStep, "adopt">): AdoptionParams => ({ kind, sessionId }),
  };
}

export type Adopting = ReturnType<typeof useAdoption>;
