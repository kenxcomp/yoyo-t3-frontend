import * as Schema from "effect/Schema";

import { BridgeHubRegistration } from "./bridge.ts";
import { knownOr } from "./lenient.ts";

/** The longest answer or request that the hub takes. */
export const BRIDGE_TEXT_LIMIT = 2_000;

const Place = Schema.Struct({
  repository: Schema.String,
  project: Schema.NullOr(Schema.String),
  groupId: Schema.NullOr(Schema.String),
  branch: Schema.String,
  stream: Schema.String,
  link: Schema.NullOr(Schema.String),
});

export const HubBusRow = Schema.Struct({ ...Place.fields, open: Schema.Int });
export type HubBusRow = typeof HubBusRow.Type;

export const HubItem = Schema.Struct({
  ...Place.fields,
  /** `#12`, or `#12 r2` from the second revision on. */
  label: Schema.String,
  /** `12:1`, or `1-12:1` after a recovery of the hub: number and revision. */
  version: Schema.String,
  rev: Schema.Int,
  state: knownOr(["open", "claimed", "info"]),
  kind: Schema.String,
  summary: Schema.String,
  options: Schema.Array(Schema.String),
  recommendation: Schema.NullOr(Schema.String),
  links: Schema.Array(Schema.String),
  strict: Schema.Boolean,
  /** Only a hint that the hub has shown the item in its conversation. */
  listed: Schema.Boolean,
  interaction: Schema.Struct({
    mode: knownOr(["answer", "chat"]),
    reason: Schema.NullOr(knownOr(["human_blocker", "marked", "unclear"])),
  }),
  pendingReply: Schema.NullOr(Schema.Struct({ replyId: Schema.String })),
  /** Seconds since the epoch. */
  createdAt: Schema.Number,
});
export type HubItem = typeof HubItem.Type;

export const HubRequest = Schema.Struct({
  label: Schema.String,
  version: Schema.String,
  state: knownOr(["choosing", "sent", "claimed"]),
  outcome: Schema.NullOr(Schema.String),
  prompt: Schema.NullOr(Schema.String),
  offers: Schema.Array(Schema.String),
  target: Schema.NullOr(Place),
  link: Schema.NullOr(Schema.String),
  line: Schema.NullOr(Schema.String),
  /** Null and `unknown` offer only the conversation. */
  continuation: Schema.NullOr(knownOr(["choose", "branch", "resume"])),
});
export type HubRequest = typeof HubRequest.Type;

export const HubEndedRow = Schema.Struct({
  label: Schema.String,
  kind: knownOr(["item", "reply", "request"]),
  reason: Schema.NullOr(Schema.String),
  /** Seconds since the epoch. */
  endedAt: Schema.Number,
  summary: Schema.String,
  link: Schema.NullOr(Schema.String),
});
export type HubEndedRow = typeof HubEndedRow.Type;

export const HubGroupDecision = Schema.Struct({
  repository: Schema.String,
  groupId: Schema.String,
  taskId: Schema.NullOr(Schema.String),
  decisionId: Schema.String,
  options: Schema.Array(Schema.String),
  recommendation: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
});
export type HubGroupDecision = typeof HubGroupDecision.Type;

export const BridgeProblem = Schema.Struct({ scope: Schema.String, code: Schema.String });
export type BridgeProblem = typeof BridgeProblem.Type;

/** One page of `GET /v1/hub`. The bridge pages every list with the same cursor. */
export const BridgeHub = Schema.Struct({
  registration: Schema.Struct({
    ...BridgeHubRegistration.fields.registration.fields,
    epoch: Schema.NullOr(Schema.String),
  }),
  active: Schema.NullOr(HubItem),
  bus: Schema.Array(HubBusRow),
  queue: Schema.Array(HubItem),
  claimed: Schema.Array(HubItem),
  info: Schema.Array(HubItem),
  requests: Schema.Array(HubRequest),
  today: Schema.Array(HubEndedRow),
  historyComplete: Schema.Boolean,
  groupDecisions: Schema.Array(HubGroupDecision),
  problems: Schema.Array(BridgeProblem),
});
export type BridgeHub = typeof BridgeHub.Type;

export const BridgeConfirmation = Schema.Struct({
  id: Schema.String,
  expiresInSeconds: Schema.Number,
});
export type BridgeConfirmation = typeof BridgeConfirmation.Type;

/** `reply.prepare`. `text` is the exact message that a confirmed answer sends. */
export const BridgeReplyPreparation = Schema.Struct({
  confirmation: BridgeConfirmation,
  expected: Schema.String,
  preview: Schema.Struct({ item: HubItem, text: Schema.String }),
});
export type BridgeReplyPreparation = typeof BridgeReplyPreparation.Type;

export type HubAnswer = { readonly option: number } | { readonly text: string };
export type HubContinuation =
  | { readonly choose: number }
  | { readonly branch: string; readonly stream?: string }
  | Record<string, never>;
