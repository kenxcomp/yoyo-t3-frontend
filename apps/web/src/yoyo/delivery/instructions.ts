import {
  type BridgeEnvelope,
  type BridgeErrorCode,
  BridgeInstruction,
  decodeBridgeData,
} from "@t3tools/yoyo-link/bridge";
import { BridgeSettlePreparation, type SettlePreview } from "@t3tools/yoyo-link/groups";
import { BridgeReplyPreparation, type HubAnswer, type HubItem } from "@t3tools/yoyo-link/hub";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type {
  CleanupTask,
  Refused,
  StrictPreview,
  Submission,
  SubmitRefusal,
  SubmitResult,
} from "./delivery";
import type { ModuleAccess, ModuleName } from "./moduleAccess";

export const refused = (
  reason: SubmitRefusal,
  more: Partial<Pick<Refused, "detail" | "conversation">> = {},
): Refused => ({ status: "refused", reason, detail: null, conversation: null, ...more });

/** A step fails with the result that the submission then has. Nothing was sent. */
type Changed = Extract<SubmitResult, { readonly status: "answer_changed" | "cleanup_changed" }>;

const REFUSALS: Partial<Record<BridgeErrorCode, SubmitRefusal>> = {
  state_changed: "state_changed",
  unknown_target: "state_changed",
  chat_only: "chat_only",
  integration_unproven: "integration_unproven",
  owner_refused: "owner_refused",
  busy: "no_answer",
  capacity: "no_answer",
};

const OwnerRefusal = Schema.Struct({
  reason: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
});
const decodeOwnerRefusal = Schema.decodeUnknownOption(OwnerRefusal);

const refusalOf = ({ data }: BridgeEnvelope, code: BridgeErrorCode): Refused => {
  const reason = REFUSALS[code] ?? "refused";
  if (reason !== "owner_refused") return refused(reason);
  const owner = Option.getOrNull(decodeOwnerRefusal(data));
  return refused(reason, { detail: owner?.reason ?? null, conversation: owner?.link ?? null });
};

type Question = { readonly action: string } & Record<string, string | object>;

/** Null if the confirmation is no longer valid. */
const ask = Effect.fnUntraced(function* <A, I>(
  modules: ModuleAccess,
  module: ModuleName,
  question: Question,
  schema: Schema.Codec<A, I>,
): Effect.fn.Return<A | null, Refused> {
  const envelope = yield* modules.ask(module, question);
  if (envelope === null) return yield* Effect.fail(refused("no_answer"));
  const code = envelope.error?.code;
  if (code === "confirmation_invalid") return null;
  if (code !== undefined) return yield* Effect.fail(refusalOf(envelope, code));
  return yield* decodeBridgeData(schema, envelope).pipe(
    Effect.mapError(() => refused("no_answer")),
  );
});

const askPlain = <A, I>(...given: Parameters<typeof ask<A, I>>): Effect.Effect<A, Refused> =>
  ask(...given).pipe(
    Effect.filterOrFail(
      (data) => data !== null,
      () => refused("refused"),
    ),
  );

const answerTarget = (item: HubItem, answer: HubAnswer) => ({
  target: { item: item.version },
  params: answer,
});

export const prepareReply = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  item: HubItem,
  answer: HubAnswer,
): Effect.fn.Return<StrictPreview, Refused> {
  const { confirmation, preview } = yield* askPlain(
    modules,
    "hub",
    { action: "reply.prepare", ...answerTarget(item, answer), expected: item.version },
    BridgeReplyPreparation,
  );
  if (preview.item.version !== item.version) return yield* Effect.fail(refused("state_changed"));
  return { confirmationId: confirmation.id, item: preview.item, answer, text: preview.text };
});

const isSameAnswer = (left: HubAnswer, right: HubAnswer) =>
  "option" in left
    ? "option" in right && left.option === right.option
    : "text" in right && left.text === right.text;

const isSamePreview = (left: StrictPreview, right: StrictPreview) =>
  left.text === right.text &&
  left.item.version === right.item.version &&
  left.item.summary === right.item.summary &&
  JSON.stringify(left.item.options) === JSON.stringify(right.item.options);

const instructReply = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  { item, answer, confirmed }: Extract<Submission, { readonly kind: "answer" }>,
): Effect.fn.Return<BridgeInstruction, Refused | Changed> {
  const question = {
    action: "reply.instruction",
    ...answerTarget(item, answer),
    expected: item.version,
  };
  if (!item.strict) return yield* askPlain(modules, "hub", question, BridgeInstruction);
  const isConfirmed =
    confirmed !== null &&
    confirmed.item.version === item.version &&
    isSameAnswer(confirmed.answer, answer);
  if (!isConfirmed) return yield* Effect.fail(refused("refused"));
  const instruct = Effect.fnUntraced(function* (confirmation: string) {
    const data = yield* ask(modules, "hub", { ...question, confirmation }, BridgeInstruction);
    const text = data?.instruction.text ?? confirmed.text;
    if (text === confirmed.text) return data;
    return yield* Effect.fail({
      status: "answer_changed",
      preview: { ...confirmed, text },
    } as const);
  });
  const first = yield* instruct(confirmed.confirmationId);
  if (first !== null) return first;
  // A confirmation lasts 60 seconds. Its successor counts only if it confirms the same.
  const preview = yield* prepareReply(modules, item, answer);
  const second = isSamePreview(preview, confirmed) ? yield* instruct(preview.confirmationId) : null;
  return second ?? (yield* Effect.fail({ status: "answer_changed", preview } as const));
});

const settleTarget = ({ repositoryId, groupId, taskId }: CleanupTask) => ({
  target: { repositoryId, groupId, taskId },
});

export const prepareSettle = (modules: ModuleAccess, task: CleanupTask) =>
  askPlain(
    modules,
    "groups",
    { action: "settle.prepare", ...settleTarget(task) },
    BridgeSettlePreparation,
  );

const isSameCleanup = Schema.toEquivalence(BridgeSettlePreparation.fields.preview);

const instructSettle = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  task: CleanupTask,
  confirmed: SettlePreview,
): Effect.fn.Return<BridgeInstruction, Refused | Changed> {
  const { confirmation, expected, preview } = yield* prepareSettle(modules, task);
  if (!isSameCleanup(preview, confirmed)) {
    return yield* Effect.fail({ status: "cleanup_changed", preview } as const);
  }
  const instruction = yield* ask(
    modules,
    "groups",
    {
      action: "settle.instruction",
      ...settleTarget(task),
      expected,
      confirmation: confirmation.id,
    },
    BridgeInstruction,
  );
  return instruction ?? (yield* Effect.fail(refused("refused")));
});

const instructionFor = (
  modules: ModuleAccess,
  submission: Exclude<Submission, { readonly kind: "retry" }>,
): Effect.Effect<BridgeInstruction, Refused | Changed> => {
  switch (submission.kind) {
    case "answer":
      return instructReply(modules, submission);
    case "show": {
      const { target } = submission;
      const version = "item" in target ? target.item.version : target.request.version;
      return askPlain(
        modules,
        "hub",
        {
          action: "show.instruction",
          target: "item" in target ? { item: version } : { request: version },
          params: {},
          expected: version,
        },
        BridgeInstruction,
      );
    }
    case "continue": {
      const { version } = submission.request;
      return askPlain(
        modules,
        "hub",
        {
          action: "continue.instruction",
          target: { request: version },
          params: submission.params,
          expected: version,
        },
        BridgeInstruction,
      );
    }
    case "new-request":
      return askPlain(
        modules,
        "hub",
        { action: "request.instruction", target: {}, params: { text: submission.text } },
        BridgeInstruction,
      );
    case "settle":
      return instructSettle(modules, submission.task, submission.preview);
  }
};

/** The exact message of a submission and the conversation that takes it. */
export const readMessage = Effect.fnUntraced(function* (
  modules: ModuleAccess,
  submission: Submission,
): Effect.fn.Return<{ readonly threadId: string; readonly text: string }, Refused | Changed> {
  // The plan of the session has already given its text.
  if (submission.kind === "retry") return submission;
  const { instruction } = yield* instructionFor(modules, submission);
  const { kind, threadId, text } = instruction;
  if (kind !== "compose" || threadId === null || text === null || text === "") {
    return yield* Effect.fail(refused("refused"));
  }
  return { threadId, text };
});
