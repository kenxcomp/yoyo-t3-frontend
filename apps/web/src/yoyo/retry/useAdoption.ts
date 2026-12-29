import type { AdoptionStep, BridgeAdoptionPreparation } from "@t3tools/yoyo-link/retry";
import { useState } from "react";

import { keepFocusInModule } from "../ui/ModuleFrame";
import type { AdoptionLook, AdoptionParams } from "../writes/write";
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
  const { instanceId } = view;
  const target = {
    module: "retry",
    checkoutId: shown.project.checkoutId,
    threadId: conversation.threadId,
  } as const;

  const prepare = async (params: AdoptionParams, note: Look["note"]) => {
    const result: AdoptionLook = await targetActions
      .prepareAdoption({ instanceId, target, params })
      .catch(() => ({ status: "not_now" }) as const);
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
    canConfirm: retryWrites.canWrite && look !== null && look.prepared !== null,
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
      setLook(null);
      keepFocusInModule();
    },
    confirm: () => {
      if (look === null || look.prepared === null) return;
      const { params, prepared } = look;
      writing.write(
        {
          module: "retry",
          instanceId,
          target,
          change: { action: "adopt.confirm", params, prepared },
        },
        async ({ status }) => {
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
