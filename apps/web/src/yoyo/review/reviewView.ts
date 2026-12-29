import type {
  AuditCategory,
  AuditDecision,
  AuditPatrol,
  AuditRule,
  AuditSession,
  AuditUsageRow,
  BridgeAudit,
} from "@t3tools/yoyo-link/audit";

import type { ReviewSummary } from "../connection/model";

const HOUR = 3_600_000;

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
  readonly arePatrolsLastNight: boolean;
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
  arePatrolsLastNight: false,
  patrolState: "unknown",
  areReceiptsDamaged: false,
  earlier: [],
};

/** Milliseconds since the epoch. A time that nobody can read is the oldest. */
const timeOf = (iso: string): number => {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
};

const newestFirst = (sessions: ReadonlyArray<AuditSession>) =>
  sessions.toSorted((left, right) => timeOf(right.enabledAt) - timeOf(left.enabledAt));

/**
 * The session that the page shows first: an active one, else the newest that is not archived.
 * `sessionId` null asks for that. Null if there is none.
 */
export const pickSession = (
  sessions: ReadonlyArray<AuditSession>,
  sessionId: string | null,
): AuditSession | null => {
  const wanted =
    sessionId === null ? undefined : sessions.find((row) => row.sessionId === sessionId);
  if (wanted !== undefined) return wanted;
  const own = newestFirst(sessions.filter(({ scoped }) => !scoped));
  return own.find(({ status }) => status === "active") ?? own.find((row) => !row.archived) ?? null;
};

const isLastNight = (times: ReadonlyArray<string>, now: number): boolean => {
  const from = new Date(now);
  from.setDate(from.getDate() - 1);
  from.setHours(18, 0, 0, 0);
  const to = new Date(now);
  to.setHours(12, 0, 0, 0);
  return (
    times.length > 0 &&
    times.every((at) => {
      const time = timeOf(at);
      return time >= from.getTime() && time < to.getTime();
    })
  );
};

const mineOf = (detail: NonNullable<BridgeAudit["selected"]>): ReadonlyArray<MineItem> => [
  ...detail.pendingDecisions
    .filter(({ status }) => status === "pending")
    .map((row) => ({
      key: `decision:${row.id}`,
      kind: "decision" as const,
      title: row.blockingPoint || row.category,
      lead: row.impactAnalysis,
      why: row.riskReason,
      options: row.options,
      conversation: row.threadLink || row.threadId || null,
    })),
  ...detail.refusedWaivers.map((row) => ({
    key: `waiver:${row.id}`,
    kind: "waiver" as const,
    title: row.summary,
    lead: row.reason,
    why: row.rationale,
    options: [],
    conversation: row.threadLink || row.threadId || null,
  })),
];

type UsagePages = ReadonlyArray<{ readonly items: ReadonlyArray<AuditUsageRow> }>;

/** A new use between two pages moves a row to the next one, so a row can come twice. */
const readUses = (pages: UsagePages): ReadonlyArray<AuditUsageRow> => {
  const seen = new Set<string>();
  return pages
    .flatMap(({ items }) => items)
    .filter(({ auditId }) => {
      if (auditId === "") return true;
      if (seen.has(auditId)) return false;
      seen.add(auditId);
      return true;
    });
};

const rulesOf = (
  audit: BridgeAudit,
  isScoped: boolean,
  moreUses: UsagePages,
): Pick<ReviewView, "rulesState" | "rules" | "moreUsesFrom"> => {
  const { rules, usage } = audit;
  if (isScoped) return { rulesState: "off", rules: [], moreUsesFrom: null };
  if (rules.status !== "missing" && (rules.status !== "ok" || rules.digest === null)) {
    return { rulesState: "damaged", rules: [], moreUsesFrom: null };
  }
  const uses = readUses([usage, ...moreUses]);
  const isAll = usage.status === "ok" && usage.unreadable === 0 && uses.length >= usage.total;
  return {
    rulesState: "ok",
    rules: rules.items.map((rule) => {
      const own = uses.filter(({ ruleId }) => ruleId === rule.ruleId);
      return { rule, uses: own, count: isAll ? own.length : null };
    }),
    moreUsesFrom: usage.status !== "damaged" && uses.length < usage.total ? uses.length : null,
  };
};

const patrolStateOf = (
  session: AuditSession,
  schedule: NonNullable<BridgeAudit["selected"]>["schedule"],
): ReviewView["patrolState"] => {
  if (session.status === "disabled") return "stopped";
  return schedule.scheduledTaskId !== "" && schedule.intervalMs === HOUR ? "hourly" : "unknown";
};

export const reviewView = (given: {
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
}): ReviewView => {
  const { data, target } = given.review;
  if (data === null) return NOTHING;
  const { audit, scoped, shown: selected } = data;
  const sessions = [...audit.sessions, ...scoped];
  const session = selected?.session ?? null;
  const base = {
    session,
    ...rulesOf(audit, session?.scoped === true, given.moreUses ?? []),
    earlier: newestFirst(sessions.filter((row) => row.session !== session?.session)),
  };
  if (selected === null || session === null) {
    // A session that is listed but can't be read is not the same as none.
    const isLost =
      pickSession(sessions, target.sessionId) !== null ||
      audit.problems.some(({ code }) => code === "unreadable");
    return { ...NOTHING, ...base, page: isLost ? "unreadable" : "empty" };
  }

  const { detail, patrols } = selected;
  const areReceiptsDamaged = detail.receipts !== "ok";
  const categories = detail.categories
    .filter(({ decisions }) => decisions.length > 0)
    .map((row) => (areReceiptsDamaged ? { ...row, confirmed: false } : row));
  const decisions = categories.flatMap((row) => row.decisions);
  const open = categories.filter(({ confirmed }) => !confirmed);
  const shown = categories.find(({ category }) => category === given.wanted) ?? open.at(0) ?? null;
  return {
    ...base,
    page: categories.length === 0 ? "empty" : open.length === 0 ? "seen" : "category",
    count: decisions.length,
    isLastNight: isLastNight(
      decisions.map(({ decidedAt }) => decidedAt),
      given.now,
    ),
    tally: categories.map((row) => ({
      category: row.category,
      count: row.decisions.length,
      isSeen: row.confirmed,
    })),
    shown,
    left: open.filter((row) => row !== shown),
    seen: categories.filter((row) => row.confirmed && row !== shown),
    mine: mineOf(detail),
    patrols,
    isCalm:
      patrols.length > 0 &&
      patrols.every((row) => row.forgottenReportsRecovered === 0 && row.pendingAdded === 0),
    arePatrolsLastNight: isLastNight(
      patrols.map(({ at }) => at),
      given.now,
    ),
    patrolState: patrolStateOf(session, detail.schedule),
    areReceiptsDamaged,
  };
};

/** Whether "Don't ask again" can be offered, and otherwise why not. */
export const ruleOffer = (
  view: ReviewView,
  category: AuditCategory,
): "offered" | "always_asked" | "rules_damaged" => {
  if (!category.eligible || view.rulesState === "off") return "always_asked";
  return view.rulesState === "damaged" ? "rules_damaged" : "offered";
};

/** The options with the one that was chosen. An own answer of the agent is in none of them. */
export const chosenOption = (
  decision: AuditDecision,
): { readonly index: number } | { readonly own: string } => {
  const choice = decision.recommendedChoice.trim();
  const equal = decision.availableOptions.flatMap((option, index) =>
    option.trim() === choice ? [index] : [],
  );
  const [index] = equal;
  return index !== undefined && equal.length === 1 ? { index } : { own: choice };
};
