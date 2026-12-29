import * as Schema from "effect/Schema";

import { BridgeProblem } from "./hub.ts";
import { knownOr, RecordedCount, RecordedText, RecordedTexts } from "./lenient.ts";
import { BridgeScope } from "./models.ts";

export const RULE_SCOPES = ["project", "global"] as const;
export type RuleScope = (typeof RULE_SCOPES)[number];

const RiskLevel = knownOr(["low", "medium", "high"]);

export const AuditSession = Schema.Struct({
  /** A handle that belongs to this bridge instance. */
  session: Schema.String,
  sessionId: Schema.String,
  status: knownOr(["active", "disabled"]),
  /** Only the archive still has the session. */
  archived: Schema.Boolean,
  /** It belongs to a scope and not to a project. */
  scoped: Schema.Boolean,
  /** The bridge names the project here if the session is not scoped. */
  scopeLabel: Schema.String,
  targetBranch: Schema.String,
  groupId: Schema.NullOr(Schema.String),
  /** ISO times, empty if there is none. */
  enabledAt: Schema.String,
  disabledAt: Schema.String,
});
export type AuditSession = typeof AuditSession.Type;

export const AuditDecision = Schema.Struct({
  id: Schema.String,
  digest: Schema.String,
  decidedAt: Schema.String,
  threadId: Schema.String,
  threadLink: Schema.String,
  riskLevel: RiskLevel,
  summary: Schema.String,
  recommendedChoice: Schema.String,
  rationale: Schema.String,
  availableOptions: Schema.Array(Schema.String),
  /** The text for the agent, copied as it is. */
  correctionPrompt: Schema.String,
});
export type AuditDecision = typeof AuditDecision.Type;

export const AuditCategory = Schema.Struct({
  category: Schema.String,
  /** The owner's Chinese name. */
  label: Schema.String,
  /** A standing rule may cover it. */
  eligible: Schema.Boolean,
  ineligibleReason: Schema.String,
  confirmed: Schema.Boolean,
  /** The rule that applies. A project rule comes before a global one. */
  rule: Schema.NullOr(Schema.Struct({ ruleId: Schema.String, scope: knownOr(RULE_SCOPES) })),
  decisions: Schema.Array(AuditDecision),
  revision: Schema.String,
});
export type AuditCategory = typeof AuditCategory.Type;

export const AuditPendingDecision = Schema.Struct({
  id: RecordedText,
  recordedAt: RecordedText,
  threadId: RecordedText,
  threadLink: RecordedText,
  category: RecordedText,
  blockingPoint: RecordedText,
  riskReason: RecordedText,
  impactAnalysis: RecordedText,
  options: RecordedTexts,
  recommendedOption: RecordedText,
  status: RecordedText,
});
export type AuditPendingDecision = typeof AuditPendingDecision.Type;

/** A visual waiver that the session has refused. */
export const AuditRefusedWaiver = Schema.Struct({
  id: RecordedText,
  threadId: RecordedText,
  threadLink: RecordedText,
  summary: RecordedText,
  rationale: RecordedText,
  reason: RecordedText,
  refusedAt: RecordedText,
});
export type AuditRefusedWaiver = typeof AuditRefusedWaiver.Type;

export const AuditRule = Schema.Struct({
  category: Schema.String,
  label: Schema.String,
  scope: knownOr(RULE_SCOPES),
  ruleId: Schema.String,
  /** A global rule that a project rule covers. */
  hidden: Schema.Boolean,
});
export type AuditRule = typeof AuditRule.Type;

export const AuditUsageRow = Schema.Struct({
  auditId: RecordedText,
  at: RecordedText,
  ruleId: RecordedText,
  category: RecordedText,
  summary: RecordedText,
  recommendedChoice: RecordedText,
});
export type AuditUsageRow = typeof AuditUsageRow.Type;

export const AuditPatrol = Schema.Struct({
  sessionId: RecordedText,
  at: RecordedText,
  summary: RecordedText,
  threadsChecked: RecordedCount,
  forgottenReportsRecovered: RecordedCount,
  autoDecisionsMade: RecordedCount,
  pendingAdded: RecordedCount,
});
export type AuditPatrol = typeof AuditPatrol.Type;

/** One page of `GET /v1/audit`. The pages count sessions. */
export const BridgeAudit = Schema.Struct({
  sessions: Schema.Array(AuditSession),
  selected: Schema.NullOr(
    Schema.Struct({
      session: Schema.String,
      categories: Schema.Array(AuditCategory),
      pendingDecisions: Schema.Array(AuditPendingDecision),
      refusedWaivers: Schema.Array(AuditRefusedWaiver),
      schedule: Schema.Struct({
        /** Empty without a bound patrol. */
        scheduledTaskId: RecordedText,
        intervalMs: RecordedCount,
      }),
      /** `damaged` if nobody can say what has been seen. */
      receipts: knownOr(["ok", "damaged"]),
    }),
  ),
  rules: Schema.Struct({
    status: knownOr(["ok", "missing", "damaged"]),
    digest: Schema.NullOr(Schema.String),
    items: Schema.Array(AuditRule),
  }),
  usage: Schema.Struct({
    status: knownOr(["ok", "missing", "partial", "damaged"]),
    total: Schema.Int,
    offset: Schema.Int,
    limit: Schema.Int,
    items: Schema.Array(AuditUsageRow),
    unreadable: Schema.Int,
  }),
  /** Of all sessions, newest first. */
  patrols: Schema.Array(AuditPatrol),
  /** Null for a read without a thread. */
  scope: Schema.NullOr(BridgeScope),
  problems: Schema.Array(BridgeProblem),
});
export type BridgeAudit = typeof BridgeAudit.Type;

/** `result` of `rule.revoke`. The rule that applies after it, if there is still one. */
export const RuleRevoked = Schema.Struct({
  effective: Schema.NullOr(Schema.Struct({ scope: knownOr(RULE_SCOPES) })),
});
