import type {
  AuditCategory,
  AuditDecision,
  AuditPatrol,
  AuditRule,
  AuditSession,
  AuditUsageRow,
} from "@t3tools/yoyo-link/audit";

import type { ReviewSummary } from "../connection/model";

/** Something that autonomous mode has left to the user. It is answered in its conversation. */
export interface MineItem {
  readonly key: string;
  readonly kind: "decision" | "waiver";
  readonly title: string;
  readonly lead: string;
  readonly why: string;
  readonly options: ReadonlyArray<string>;
  /** A T3 link or a thread ID. Null without one. */
  readonly conversation: string | null;
}

export interface RuleRow {
  readonly rule: AuditRule;
  /** The newest uses of exactly this rule that were read so far. */
  readonly uses: ReadonlyArray<AuditUsageRow>;
  /** Null while not every use was read, because the number would be too small. */
  readonly count: number | null;
}

export interface ReviewView {
  /**
   * `category` has decisions that were not looked through. `seen` has only others. `empty` has no
   * decision at all. `unreadable` has no data.
   */
  readonly page: "category" | "seen" | "empty" | "unreadable";
  readonly session: AuditSession | null;
  /** All decisions of the session. */
  readonly count: number;
  /** Every decision was made between 18:00 yesterday and 12:00 today, local time. */
  readonly isLastNight: boolean;
  /** In the order of the bridge. */
  readonly tally: ReadonlyArray<{
    readonly category: string;
    readonly count: number;
    readonly isSeen: boolean;
  }>;
  /** The wanted category if it is there, else the first one that is not seen. */
  readonly shown: AuditCategory | null;
  /** Not seen, without `shown`. */
  readonly left: ReadonlyArray<AuditCategory>;
  /** Seen, without `shown`. */
  readonly seen: ReadonlyArray<AuditCategory>;
  readonly mine: ReadonlyArray<MineItem>;
  /** `off` for a scoped session, which has no rules. */
  readonly rulesState: "ok" | "damaged" | "off";
  readonly rules: ReadonlyArray<RuleRow>;
  /** More uses can be read from this offset. Null if there are none. */
  readonly moreUsesFrom: number | null;
  /** Patrols of the shown session, newest first. */
  readonly patrols: ReadonlyArray<AuditPatrol>;
  /** Every patrol has recovered and added nothing. False without a patrol. */
  readonly isCalm: boolean;
  readonly patrolState: "hourly" | "stopped" | "unknown";
  /** Nobody can say what was seen, so nothing can be confirmed. */
  readonly areReceiptsDamaged: boolean;
  /** Sessions of the project and of scopes, newest first, without the shown one. */
  readonly earlier: ReadonlyArray<AuditSession>;
}

const NOTHING: ReviewView = {
  page: "unreadable",
  session: null,
  count: 0,
  isLastNight: false,
  tally: [],
  shown: null,
  left: [],
  seen: [],
  mine: [],
  rulesState: "ok",
  rules: [],
  moreUsesFrom: null,
  patrols: [],
  isCalm: false,
  patrolState: "unknown",
  areReceiptsDamaged: false,
  earlier: [],
};

export const reviewView = (_given: {
  readonly review: ReviewSummary;
  /** Milliseconds since the epoch. */
  readonly now: number;
  /** The key of a category that the user has opened. */
  readonly wanted: string | null;
  /** Pages of uses that were read after the first one, in order. */
  readonly moreUses?: ReadonlyArray<{
    readonly offset: number;
    readonly items: ReadonlyArray<AuditUsageRow>;
  }>;
}): ReviewView => NOTHING;

/**
 * The session that the page shows first: an active one, else the newest that is not archived.
 * `sessionId` null asks for that. Null if there is none.
 */
export const pickSession = (
  _sessions: ReadonlyArray<AuditSession>,
  _sessionId: string | null,
): AuditSession | null => null;

/** Whether "Don't ask again" can be offered, and otherwise why not. */
export const ruleOffer = (
  _view: ReviewView,
  _category: AuditCategory,
): "offered" | "always_asked" | "rules_damaged" => "always_asked";

/** The options with the one that was chosen. An own answer of the agent is in none of them. */
export const chosenOption = (
  _decision: AuditDecision,
): { readonly index: number } | { readonly own: string } => ({ own: "" });
