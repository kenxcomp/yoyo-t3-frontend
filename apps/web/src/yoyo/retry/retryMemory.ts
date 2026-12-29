import { useRemembered, useWindowMemory, windowMemory } from "../target/windowMemory";
import type { PlanEnd } from "./planOpen";
import type { RetryStart, StartResult } from "./planRetry";
import type { PickedModel } from "./retryView";

/** What the user has chosen and typed for the next retry of one conversation. */
export interface RetryForm {
  /** Null means the newest round. */
  readonly start: RetryStart | null;
  /** The last round of the slider. Null follows the newest one. */
  readonly last: string | null;
  /** The new name of a moment, for the round or the saved moment with this ID. */
  readonly naming: { readonly of: string; readonly text: string } | null;
  /** Edited requests, by `startKey`. */
  readonly requests: Readonly<Record<string, string>>;
  readonly extra: string;
  readonly picked: ReadonlyArray<PickedModel>;
  /** Efforts that the user has chosen, by `modelKey`. */
  readonly efforts: Readonly<Record<string, string>>;
  readonly comboName: string;
  readonly blind: boolean;
  /** The last click has got no answer. */
  readonly awaited: boolean;
  /** The end of a plan that the user has followed, or answered with another plan. */
  readonly seenEnd: PlanEnd | null;
}

export const EMPTY_FORM: RetryForm = {
  start: null,
  last: null,
  naming: null,
  requests: {},
  extra: "",
  picked: [],
  efforts: {},
  comboName: "",
  blind: false,
  awaited: false,
  seenEnd: null,
};

const forms = windowMemory<RetryForm>(EMPTY_FORM);
const winners = windowMemory<string | null>(null);
const starts = windowMemory<StartResult | null>(null);

export const startKey = (start: RetryStart): string => JSON.stringify(start);

export const modelKey = ({ provider, model }: Pick<PickedModel, "provider" | "model">): string =>
  JSON.stringify([provider, model]);

/** By conversation. */
export function useRetryForm(threadId: string) {
  const [form, change] = useRemembered(forms, threadId);
  return [form, (next: Partial<RetryForm>) => change((now) => ({ ...now, ...next }))] as const;
}

/** The result that the user has selected, by session. */
export const useWinner = (sessionId: string) => useRemembered(winners, sessionId);

/** Why the message of a session was not sent, by session. */
export const useStartResult = (sessionId: string) => useRemembered(starts, sessionId);

/** Keeps the start result of a session whose page is not shown yet. */
export const useStartResults = () => useWindowMemory(starts)[1];
