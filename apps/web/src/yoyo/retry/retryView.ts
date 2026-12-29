import type { ModelChoice, ModelRoute } from "@t3tools/yoyo-link/models";
import {
  ADOPTION_STEPS,
  type AdoptionStep,
  type BridgeRetry,
  type RetryCandidate,
  type RetryFile,
  type RetrySession,
  type RetrySnapshot,
} from "@t3tools/yoyo-link/retry";

import type { FactsState, RetrySummary } from "../connection/model";
import { isUnreadable } from "../hub/hubView";
import { labelOf } from "../models/routes";
import { withoutLinks } from "../ui/links";
import type { RetryStart } from "./planRetry";

export { comboNameState, suggestedModels, useableCombo } from "./suggestions";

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

/** Whether the bridge can say which rounds there are. Unknown ones are never the same as none. */
export type RoundsState =
  | "known"
  /** T3 has not told the bridge yet. */
  | "waiting"
  /** T3 could not read them. */
  | "unread";

export interface RetryView {
  readonly page: RetryPage;
  /** The session of `prepared` and the pages after it. */
  readonly session: RetrySession | null;
  readonly roundsState: RoundsState;
  /** Finished rounds, the oldest first. None unless they are known. */
  readonly rounds: ReadonlyArray<Round>;
  /** Every saved moment, newest first. */
  readonly moments: ReadonlyArray<SavedMoment>;
  /** Sessions without an outcome, without the shown one. Unfinished adoptions come first. */
  readonly open: ReadonlyArray<RetrySession>;
  /** Sessions with an outcome, newest first, without the shown one. */
  readonly earlier: ReadonlyArray<RetrySession>;
}

/** The retry makes these by itself for a round that was not saved. */
const AUTOMATIC = "Auto (";
/** The page would take a moment with this name for one that was not saved by the user. */
export const isReservedName = (name: string): boolean => name.startsWith(AUTOMATIC);
const TITLE_LIMIT = 80;
const SESSION_PART = "session:";

const WEB_LINK = /!?\[([^\]]*)\]\([^)]*\)/g;

const titleOf = (text: string | undefined): string | null => {
  const line = text
    ?.split("\n")
    .map((row) => withoutLinks(row).replace(WEB_LINK, "$1").trim())
    .find((row) => row !== "");
  return line === undefined ? null : Array.from(line).slice(0, TITLE_LIMIT).join("");
};

const newestFirst = <Row extends { readonly createdAt: number }>(rows: ReadonlyArray<Row>) =>
  rows.toSorted((left, right) => right.createdAt - left.createdAt);

const roundsOf = (
  { runs }: BridgeRetry,
  saved: ReadonlyArray<RetrySnapshot>,
  local: ReadonlyMap<string, LocalRound>,
): ReadonlyArray<Round> =>
  runs
    .filter(({ status }) => status === "completed")
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .map(({ runId, ordinal, model, provider }) => ({
      runId,
      ordinal,
      title: titleOf(local.get(runId)?.text),
      model,
      provider,
      saved: saved.filter(({ sourcePoint }) => sourcePoint?.runId === runId),
    }));

const isAdoptionOpen = ({ adoption }: RetrySession): boolean =>
  adoption?.state === "resumable" || adoption?.state === "uncertain";

const pageOfSession = (session: RetrySession): RetryPage => {
  const { candidates, adoption, outcome } = session;
  if (isAdoptionOpen(session)) return "adoption";
  if (outcome !== null) return "ended";
  if (adoption?.state === "unknown") return "adoption";
  if (candidates.length > 0 && candidates.every(({ status }) => status === "pending")) {
    return "prepared";
  }
  return candidates.some(({ status }) => status === "pending" || status === "running")
    ? "running"
    : "results";
};

const roundsStateOf = ({ facts }: BridgeRetry, published: FactsState): RoundsState => {
  if (facts.runs === "ok" || published === "nothing") return "known";
  return published === "catalog_only" || published === "unavailable" ? "unread" : "waiting";
};

export const retryView = (given: {
  readonly retry: RetrySummary;
  readonly facts: FactsState;
  readonly local: ReadonlyMap<string, LocalRound>;
  /** `ModulePlace.part`. */
  readonly part: string | null;
}): RetryView => {
  const { retry, facts, local, part } = given;
  const { data, status } = retry;
  if (status === "damaged" || data === null || isUnreadable(status)) {
    const page = status === "damaged" ? "damaged" : "unreadable";
    return {
      page,
      session: null,
      roundsState: "waiting",
      rounds: [],
      moments: [],
      open: [],
      earlier: [],
    };
  }
  const saved = newestFirst(data.snapshots.filter(({ label }) => !label.startsWith(AUTOMATIC)));
  const roundsState = roundsStateOf(data, facts);
  const rounds = roundsState === "known" ? roundsOf(data, saved, local) : [];
  const moments = saved.map((snapshot) => ({
    snapshot,
    round: rounds.find(({ runId }) => runId === snapshot.sourcePoint?.runId) ?? null,
  }));
  const sessions = newestFirst(data.sessions);
  const isOpen = (session: RetrySession) => session.outcome === null || isAdoptionOpen(session);
  const open = [
    ...sessions.filter(isAdoptionOpen),
    ...sessions.filter((session) => isOpen(session) && !isAdoptionOpen(session)),
  ];
  const wanted = part?.startsWith(SESSION_PART) === true ? part.slice(SESSION_PART.length) : null;
  const session =
    part === "new" || part === "pick"
      ? null
      : (sessions.find(({ sessionId }) => sessionId === wanted) ?? open.at(0) ?? null);

  const hasNothing = rounds.length === 0 && moments.length === 0;
  // A record that is missing from the answer would make a full store look empty.
  const isPart = status === "partial" || !retry.complete;
  const start =
    hasNothing && isPart && sessions.length === 0
      ? "unreadable"
      : part === "pick" && !(hasNothing && roundsState === "known")
        ? "pick"
        : hasNothing
          ? "empty"
          : "moment";
  return {
    page: session === null ? start : pageOfSession(session),
    session,
    roundsState,
    rounds,
    moments,
    open: open.filter((row) => row !== session),
    earlier: sessions.filter((row) => !isOpen(row) && row !== session),
  };
};

/** The rounds of the slider that end with `last`, or the newest ones for null. */
export const roundWindow = (
  rounds: ReadonlyArray<Round>,
  last: string | null,
): {
  readonly shown: ReadonlyArray<Round>;
  /** The run IDs with which the window moves. Null at an end. */
  readonly earlier: string | null;
  readonly later: string | null;
} => {
  const newest = rounds.length - 1;
  const wanted = rounds.findIndex(({ runId }) => runId === last);
  const end = wanted < 0 ? newest : wanted;
  const start = Math.max(0, end - ROUNDS_SHOWN + 1);
  const idAt = (index: number) => rounds[index]?.runId ?? null;
  return {
    shown: rounds.slice(start, end + 1),
    earlier: start === 0 ? null : idAt(Math.max(end - ROUNDS_SHOWN, ROUNDS_SHOWN - 1)),
    later: end >= newest ? null : idAt(Math.min(end + ROUNDS_SHOWN, newest)),
  };
};

/** The code of a round comes back only from a saved moment, so that is what a round selects. */
export const startOf = ({ runId, saved: [newest] }: Round): RetryStart =>
  newest === undefined ? { runId } : { snapshotId: newest.snapshotId };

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

/**
 * What the page starts with: the newest round, with its code if it was saved. Null while the rounds
 * are not known, because a newer one can exist than any saved moment.
 */
export const firstStart = (view: RetryView): RetryStart | null => {
  if (view.roundsState !== "known") return null;
  const round = view.rounds.at(-1);
  if (round !== undefined) return startOf(round);
  const [saved] = view.moments;
  return saved === undefined ? null : { snapshotId: saved.snapshot.snapshotId };
};

/** Null if it is not listed any more. The newest round is selected for null. */
export const momentOf = (view: RetryView, start: RetryStart | null): Moment | null => {
  const newest = view.rounds.at(-1);
  if (start !== null && "snapshotId" in start) {
    const found = view.moments.find(({ snapshot }) => snapshot.snapshotId === start.snapshotId);
    return found === undefined
      ? null
      : { start, round: found.round, snapshot: found.snapshot, code: "restores", canSave: false };
  }
  const round = start === null ? newest : view.rounds.find(({ runId }) => runId === start.runId);
  if (round === undefined) return null;
  return {
    start: { runId: round.runId },
    round,
    snapshot: null,
    code: "stays",
    canSave: round === newest && round.saved.length === 0,
  };
};

/**
 * The request that is repeated. For a saved moment it is that of the round after it, because the
 * user is unhappy with that one. An empty text must be written by the user.
 */
export const requestOf = (
  view: RetryView,
  moment: Moment,
  local: ReadonlyMap<string, LocalRound>,
): LocalRound => {
  const { round, snapshot } = moment;
  const next =
    snapshot === null || round === null
      ? undefined
      : // A round that the retry page has started itself has no request of the user.
        view.rounds.find(({ ordinal, runId }) => ordinal > round.ordinal && local.has(runId));
  const repeated = next ?? round;
  const known = repeated === null ? undefined : local.get(repeated.runId);
  return known ?? { text: "", hasAttachments: false };
};

/** The exact `prompt` of the plan: the request, a blank line, and what was added. */
export const promptOf = (request: string, extra: string): string =>
  [request.trim(), extra.trim()].filter((part) => part !== "").join("\n\n");

/** One choice of the model page. */
export interface PickedModel extends ModelRoute {
  readonly label: string;
}

/** A session that must not say which model has made which result. */
export const isHidden = (session: RetrySession): boolean => session.blind && !session.revealed;

/** The name of a model, or the letter of the option while it is hidden. */
export type CandidateName = { readonly option: string } | { readonly model: string };

/** The letter of a result. */
export const optionOf = ({ alias }: RetryCandidate): string =>
  alias.trim().split(/\s+/).at(-1) ?? "";

export const candidateName = (
  session: RetrySession,
  candidate: RetryCandidate,
  catalog: ReadonlyArray<ModelChoice>,
): CandidateName => {
  const { provider, model } = candidate;
  if (isHidden(session) || model === null) return { option: optionOf(candidate) };
  return { model: provider === null ? model : labelOf({ provider, model }, catalog) };
};

/**
 * The files of a result. While the session is hidden, a new or unknown file is only counted,
 * because a model can write its own name there.
 */
export const shownFiles = (
  session: RetrySession,
  files: ReadonlyArray<RetryFile>,
): {
  readonly files: ReadonlyArray<RetryFile>;
  readonly withheld: {
    readonly count: number;
    readonly added: number;
    readonly removed: number;
  } | null;
} => {
  if (!isHidden(session)) return { files, withheld: null };
  const isOld = ({ change }: RetryFile) =>
    change === "modified" || change === "deleted" || change === "type_changed";
  const others = files.filter((file) => !isOld(file));
  const sum = (of: "added" | "removed") =>
    others.reduce((total, file) => total + (file[of] ?? 0), 0);
  return {
    files: files.filter(isOld),
    withheld:
      others.length === 0
        ? null
        : { count: others.length, added: sum("added"), removed: sum("removed") },
  };
};

/** The ways on that the bridge offers, in its order. An unknown one is left out. */
export const adoptionSteps = ({ adoption }: RetrySession): ReadonlyArray<AdoptionStep> =>
  adoption === null || adoption.state === "unknown"
    ? []
    : adoption.offers.flatMap((offer) => ADOPTION_STEPS.find((step) => step === offer) ?? []);
