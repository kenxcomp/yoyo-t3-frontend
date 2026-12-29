import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";
import { createContext, type ReactNode, use, useState } from "react";

import { type Delivery, deliveryKey } from "../delivery/delivery";
import { numberOf } from "./hubView";

/** What the user has put into the form of one question. */
interface Draft {
  /** `deliveryKey.answer` of the revision that it was meant for. */
  readonly key: string;
  readonly text: string;
  readonly option: number | null;
}

interface RequestDraft {
  /** The request that the text belongs to. It has one from the first letter on. */
  readonly id: string | null;
  readonly text: string;
  /** The last click has sent exactly this text, so nothing is lost if the form is emptied. */
  readonly isSent: boolean;
}

interface HubMemory {
  /** By the number of the question. */
  readonly drafts: ReadonlyMap<string, Draft>;
  /** The question that was edited last. */
  readonly edited: string | null;
  readonly request: RequestDraft;
}

const EMPTY: HubMemory = {
  drafts: new Map(),
  edited: null,
  request: { id: null, text: "", isSent: false },
};

type Change = (next: (memory: HubMemory) => HubMemory) => void;
const HubMemoryContext = createContext<readonly [HubMemory, Change] | null>(null);

/** Keeps what the user has typed while another module is shown. A reload empties it. */
export function HubMemoryProvider(props: { readonly children: ReactNode }) {
  const [memory, setMemory] = useState(EMPTY);
  return <HubMemoryContext value={[memory, setMemory]}>{props.children}</HubMemoryContext>;
}

export function useHubMemory(): readonly [HubMemory, Change] {
  const own = useState(EMPTY);
  return use(HubMemoryContext) ?? own;
}

export const keepDraft =
  (item: HubItem, draft: Pick<Draft, "text" | "option">) =>
  (memory: HubMemory): HubMemory => {
    const number = numberOf(item.version);
    return {
      ...memory,
      edited: number,
      drafts: new Map(memory.drafts).set(number, { key: deliveryKey.answer(item), ...draft }),
    };
  };

/** The draft of a question, unless the hub has recorded it. */
export const draftOf = (
  memory: HubMemory,
  item: HubItem,
  deliveries: ReadonlyMap<string, Delivery>,
): Draft | null => {
  const draft = memory.drafts.get(numberOf(item.version));
  return draft === undefined || deliveries.get(draft.key)?.phase.status === "recorded"
    ? null
    : draft;
};

/** Typed text wins over an option. */
export const answerOf = (draft: Pick<Draft, "text" | "option">): HubAnswer | null => {
  const text = draft.text.trim();
  return text !== "" ? { text } : draft.option === null ? null : { option: draft.option };
};
