import type { BridgeModels, ModelChoice, ModelRoute } from "@t3tools/yoyo-link/models";
import type {
  AdoptionStep,
  RetryCandidate,
  RetryCombo,
  RetryFile,
  RetrySession,
  RetrySnapshot,
} from "@t3tools/yoyo-link/retry";

import type { RetrySummary } from "../connection/model";
import type { RetryStart } from "./planRetry";

export const MODELS_LIMIT = 12;
export const COMBOS_LIMIT = 20;
export const COMBO_NAME_LIMIT = 40;
export const MOMENT_NAME_LIMIT = 64;
/** The slider shows this many rounds at once. */
export const ROUNDS_SHOWN = 12;
export const SUGGESTIONS = 8;

/** What T3's own copy of the conversation says about a round, by run ID. */
export interface LocalRound {
  /** The message of the user. */
  readonly text: string;
  readonly hasAttachments: boolean;
}

export interface Round {
  readonly runId: string;
  /** "Round n". */
  readonly ordinal: number;
  /** The first line of the user's message. Null if T3 does not have it. */
  readonly title: string | null;
  readonly model: string | null;
  readonly provider: string | null;
  /** Saved moments of this round, newest first. */
  readonly saved: ReadonlyArray<RetrySnapshot>;
}

export interface SavedMoment {
  readonly snapshot: RetrySnapshot;
  /** Null if the round is not in the list of the bridge. */
  readonly round: Round | null;
}

export type RetryPage =
  /** No answer that can be read. */
  | "unreadable"
  /** The store can't be read. It is never shown as empty. */
  | "damaged"
  | "empty"
  | "moment"
  | "pick"
  | "prepared"
  | "running"
  | "results"
  | "adoption"
  | "ended";

export interface RetryView {
  readonly page: RetryPage;
  /** The session of `prepared` and the pages after it. */
  readonly session: RetrySession | null;
  /** Finished rounds, the oldest first. */
  readonly rounds: ReadonlyArray<Round>;
  /** Every saved moment, newest first. */
  readonly moments: ReadonlyArray<SavedMoment>;
  /** Sessions without an outcome, without the shown one. Unfinished adoptions come first. */
  readonly open: ReadonlyArray<RetrySession>;
  /** Sessions with an outcome, newest first, without the shown one. */
  readonly earlier: ReadonlyArray<RetrySession>;
}

export const retryView = (_given: {
  readonly retry: RetrySummary;
  readonly local: ReadonlyMap<string, LocalRound>;
  /** `ModulePlace.part`. */
  readonly part: string | null;
}): RetryView => ({
  page: "unreadable",
  session: null,
  rounds: [],
  moments: [],
  open: [],
  earlier: [],
});

/** The rounds of the slider that end with `last`, or the newest ones for null. */
export const roundWindow = (
  _rounds: ReadonlyArray<Round>,
  _last: string | null,
): {
  readonly shown: ReadonlyArray<Round>;
  /** The run IDs with which the window moves. Null at an end. */
  readonly earlier: string | null;
  readonly later: string | null;
} => ({ shown: [], earlier: null, later: null });

/** What the user has selected: a round, or a saved moment. */
export interface Moment {
  readonly start: RetryStart;
  readonly round: Round | null;
  readonly snapshot: RetrySnapshot | null;
  /** `restores` only for a saved moment. Every other start uses the code as it is now. */
  readonly code: "restores" | "stays";
  /** Only the newest round can still be saved, because the code of the others is gone. */
  readonly canSave: boolean;
}

/** Null if it is not listed any more. The newest round is selected for null. */
export const momentOf = (_view: RetryView, _start: RetryStart | null): Moment | null => null;

/**
 * The request that is repeated. For a saved moment it is that of the round after it, because the
 * user is unhappy with that one. An empty text must be written by the user.
 */
export const requestOf = (
  _view: RetryView,
  _moment: Moment,
  _local: ReadonlyMap<string, LocalRound>,
): LocalRound => ({ text: "", hasAttachments: false });

/** The exact `prompt` of the plan: the request, a blank line, and what was added. */
export const promptOf = (_request: string, _extra: string): string => "";

/** One choice of the model page. */
export interface PickedModel extends ModelRoute {
  readonly label: string;
}

/** The models that are offered first, without repetition. Only ones that can be selected. */
export const suggestedModels = (_given: {
  readonly view: RetryView;
  readonly moment: Moment;
  readonly combos: ReadonlyArray<RetryCombo>;
  /** The read of the project, with its catalog. */
  readonly models: BridgeModels;
}): ReadonlyArray<ModelChoice> => [];

/** The owner takes no other model for a retry. */
export const isSelectable = (_choice: ModelChoice): boolean => false;

/** A combination as it can be used now. `missing` has the names of models that are gone. */
export const useableCombo = (
  _combo: RetryCombo,
  _catalog: ReadonlyArray<ModelChoice>,
): { readonly picked: ReadonlyArray<PickedModel>; readonly missing: ReadonlyArray<string> } => ({
  picked: [],
  missing: [],
});

/** Whether the present choice can be saved under a name. The name is compared without spaces around. */
export const comboNameState = (
  _name: string,
  _combos: ReadonlyArray<RetryCombo>,
): "ok" | "empty" | "too_long" | "replaces" | "full" => "empty";

/** A session that must not say which model has made which result. */
export const isHidden = (session: RetrySession): boolean => session.blind && !session.revealed;

/** The name of a model, or the letter of the option while it is hidden. */
export type CandidateName = { readonly option: string } | { readonly model: string };

export const candidateName = (
  _session: RetrySession,
  _candidate: RetryCandidate,
  _catalog: ReadonlyArray<ModelChoice>,
): CandidateName => ({ option: "" });

/**
 * The files of a result. While the session is hidden, a new or unknown file is only counted,
 * because a model can write its own name there.
 */
export const shownFiles = (
  _session: RetrySession,
  _files: ReadonlyArray<RetryFile>,
): {
  readonly files: ReadonlyArray<RetryFile>;
  readonly withheld: {
    readonly count: number;
    readonly added: number;
    readonly removed: number;
  } | null;
} => ({ files: [], withheld: null });

/** The ways on that the bridge offers, in its order. An unknown one is left out. */
export const adoptionSteps = (_session: RetrySession): ReadonlyArray<AdoptionStep> => [];
