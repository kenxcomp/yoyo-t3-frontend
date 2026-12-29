import type { BridgeEnvelope } from "@t3tools/yoyo-link/bridge";
import { BridgeWriteAnswer } from "@t3tools/yoyo-link/operations";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { WriteOutcome } from "./write";

/** What one answer of the bridge says about an operation. */
export type Answer =
  | { readonly is: "outcome"; readonly outcome: WriteOutcome }
  | { readonly is: "pending" }
  /** The bridge has no record of the ID. */
  | { readonly is: "unknown_operation" }
  /** It says nothing about this operation, so it is still open what became of it. */
  | { readonly is: "unclear" };

const UNCLEAR: Answer = { is: "unclear" };
const outcome = (value: WriteOutcome): Answer => ({ is: "outcome", outcome: value });

const { reason, link } = BridgeWriteAnswer.fields;
const RefusalDetails = Schema.Struct({ reason, link });
const decodeDetails = Schema.decodeUnknownOption(RefusalDetails);
const decodeAnswer = Schema.decodeUnknownOption(BridgeWriteAnswer);

/** The bridge refuses with these before it changes anything. */
const refusalOf = (code: string, data: Schema.Json): WriteOutcome => {
  const details = Option.getOrNull(decodeDetails(data));
  switch (code) {
    case "state_changed":
    case "scope_changed":
    case "unknown_target":
    case "unknown_context":
      return { status: "changed" };
    case "dispatcher_context":
      return { status: "dispatcher", link: details?.link ?? null };
    case "confirmation_invalid":
    case "confirmation_required":
      return { status: "unconfirmed" };
    case "facts_missing":
    case "facts_expired":
    case "busy":
    case "capacity":
    case "draining":
    case "lease_revoked":
      return { status: "not_now" };
    case "operation_expired":
      return { status: "reload" };
    default:
      return { status: "refused", reason: details?.reason ?? null };
  }
};

const hasRecord = (data: Schema.Json) =>
  typeof data === "object" && data !== null && "operation" in data;

const recordedAnswer = (envelope: BridgeEnvelope): Answer => {
  const answer = Option.getOrNull(decodeAnswer(envelope.data));
  if (answer === null) return UNCLEAR;
  const { state, result, error, leftovers } = answer.operation;
  switch (state) {
    case "completed":
      return outcome({ status: "done", result });
    case "pending":
      return { is: "pending" };
    case "refused": {
      const code = error?.code ?? envelope.error?.code ?? "owner_refused";
      return outcome(refusalOf(code, envelope.data));
    }
    case "failed":
      return outcome({
        status: "failed",
        reason: error?.code === "interrupted" ? "interrupted" : "owner_failed",
        result,
        leftovers: leftovers.map(({ kind, name }) => `${kind} ${name}`),
      });
    case "interrupted":
    case "uncertain":
      return outcome({ status: "open" });
    case "unknown":
      return UNCLEAR;
  }
};

/** The answer to a `POST`. A refusal without a record is final too, because none was made. */
export const answerOfWrite = (envelope: BridgeEnvelope): Answer => {
  if (hasRecord(envelope.data)) return recordedAnswer(envelope);
  const code = envelope.error?.code;
  return code === undefined ? UNCLEAR : outcome(refusalOf(code, envelope.data));
};

/** These refuse a repeat without a word about the first request of the same ID. */
const SAYS_NOTHING_ABOUT_THE_FIRST: ReadonlySet<string> = new Set([
  "capacity",
  "internal",
  "operation_expired",
  "records_damaged",
]);
export const isAboutRepeatOnly = ({ data, error }: BridgeEnvelope): boolean =>
  !hasRecord(data) && error !== undefined && SAYS_NOTHING_ABOUT_THE_FIRST.has(error.code);

/** The answer to `GET /v1/operations/{id}`. Any other refusal is about the look and not the write. */
export const answerOfLookup = (envelope: BridgeEnvelope): Answer => {
  if (hasRecord(envelope.data)) return recordedAnswer(envelope);
  return envelope.error?.code === "unknown_operation" ? { is: "unknown_operation" } : UNCLEAR;
};
