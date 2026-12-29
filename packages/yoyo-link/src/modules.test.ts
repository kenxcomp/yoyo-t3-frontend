import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { BridgeAudit, RuleRevoked } from "./audit.ts";
import {
  BridgeFactsAccepted,
  BridgeInstruction,
  decodeBridgeData,
  decodeBridgeEnvelope,
} from "./bridge.ts";
import { BridgeGroups, BridgeSettlePreparation } from "./groups.ts";
import { BridgeHub, BridgeReplyPreparation } from "./hub.ts";
import { BridgeModels, MODEL_ROLES, SavedParts } from "./models.ts";
import { BridgeOperation, BridgeWriteAnswer } from "./operations.ts";
import {
  AdoptionResult,
  BridgeAdoptionPreparation,
  BridgeRetry,
  BridgeRetryFiles,
  PlannedSession,
  retryInstruction,
} from "./retry.ts";
import replies from "./modules.replies.json" with { type: "json" };

type Reply = keyof typeof replies;

const read = <A, I>(name: Reply, schema: Schema.Codec<A, I>) =>
  Effect.gen(function* () {
    const envelope = yield* decodeBridgeEnvelope(JSON.stringify(replies[name]));
    return { envelope, data: yield* decodeBridgeData(schema, envelope) };
  });

const readRuleRevoked = Schema.decodeUnknownEffect(RuleRevoked);
const readPlannedSession = Schema.decodeUnknownEffect(PlannedSession);
const readAdoptionResult = Schema.decodeUnknownEffect(AdoptionResult);
const readSavedParts = Schema.decodeUnknownEffect(SavedParts);

describe("replies that yoyo 07fe587 gave", () => {
  it.effect("YL-03 reads every state of the hub", () =>
    Effect.gen(function* () {
      const open = (yield* read("hub-open", BridgeHub)).data;
      assert.strictEqual(open.registration.epoch, "0-1");
      assert.strictEqual(open.active?.version, "1:1");
      assert.deepEqual(
        open.queue.map((item) => [item.strict, item.interaction.mode, item.interaction.reason]),
        [
          [true, "answer", null],
          [false, "chat", "marked"],
          [false, "chat", "unclear"],
        ],
      );
      assert.lengthOf(open.info, 1);
      const pending = (yield* read("hub-pending", BridgeHub)).data;
      assert.isTrue(pending.queue.some((item) => item.pendingReply !== null));
      assert.lengthOf((yield* read("hub-claimed", BridgeHub)).data.claimed, 1);
      const { today } = (yield* read("hub-applied", BridgeHub)).data;
      assert.isTrue(today.some((row) => row.kind === "item" && row.reason === "applied"));
      assert.strictEqual((yield* read("hub-revised", BridgeHub)).data.active?.version, "2:2");
      const retired = yield* read("hub-retired", BridgeHub);
      assert.strictEqual(retired.data.registration.status, "retired");
      const damaged = yield* read("hub-damaged", BridgeHub);
      assert.strictEqual(damaged.envelope.status, "damaged");
      assert.strictEqual(damaged.data.registration.status, "never");
      const { requests } = (yield* read("requests-choose", BridgeHub)).data;
      assert.sameMembers(
        requests.map((row) => row.continuation),
        ["branch", "choose"],
      );
      assert.isTrue(
        (yield* read("requests-sent", BridgeHub)).data.requests.some(
          (row) => row.state === "sent" && row.continuation === null,
        ),
      );
    }),
  );

  it.effect("YL-03 reads groups, previews and instructions", () =>
    Effect.gen(function* () {
      const { groups, focus } = (yield* read("groups", BridgeGroups)).data;
      assert.strictEqual(focus?.decisionId, "choose-format");
      assert.deepEqual(
        groups[0]?.tasks.map((task) => [task.state, task.settle.available]),
        [
          ["needs_user", false],
          ["waiting", false],
          ["done", true],
          ["done", true],
        ],
      );
      const settle = (yield* read("settle-prepare", BridgeSettlePreparation)).data;
      assert.strictEqual(settle.expected, settle.preview.digest);
      assert.deepEqual(settle.preview.worktrees[0]?.changes, [["??", "notes.txt"]]);
      const missing = (yield* read("settle-prepare-missing-folder", BridgeSettlePreparation)).data;
      assert.isNull(missing.preview.worktrees[0]?.branch);
      const strict = (yield* read("reply-prepare", BridgeReplyPreparation)).data;
      assert.strictEqual(strict.expected, strict.preview.item.version);
      for (const name of [
        "reply-instruction",
        "reply-instruction-strict",
        "show-instruction",
        "request-instruction",
        "continue-instruction",
        "settle-instruction",
      ] as const) {
        const { instruction } = (yield* read(name, BridgeInstruction)).data;
        assert.strictEqual(instruction.kind, "compose", name);
        assert.isNotNull(instruction.threadId, name);
        assert.isNotNull(instruction.text, name);
      }
    }),
  );

  it.effect("YL-03 reads a later value of a list as unknown", () =>
    Effect.gen(function* () {
      const later = structuredClone(replies["groups"]);
      later.data.groups[0]!.tasks[0]!.state = "later";
      later.data.groups[0]!.tasks[0]!.steps[0]!.state = "later";
      const envelope = yield* decodeBridgeEnvelope(JSON.stringify(later));
      const { groups } = yield* decodeBridgeData(BridgeGroups, envelope);
      assert.strictEqual(groups[0]?.tasks[0]?.state, "unknown");
      assert.strictEqual(groups[0]?.tasks[0]?.steps[0]?.state, "unknown");
      assert.strictEqual(groups[0]?.tasks[2]?.state, "done");
    }),
  );

  it.effect("YL-04 reads the review with its rules, patrols and damaged parts", () =>
    Effect.gen(function* () {
      const session = (yield* read("audit-session", BridgeAudit)).data;
      const { selected } = session;
      assert.strictEqual(selected?.categories[0]?.category, "product-fork");
      assert.lengthOf(selected?.categories[0]?.decisions ?? [], 2);
      assert.strictEqual(selected?.pendingDecisions[0]?.blockingPoint.length === 0, false);
      assert.deepEqual(selected?.pendingDecisions[0]?.options, ["Sign in", "Release later"]);
      assert.strictEqual(selected?.schedule.scheduledTaskId, "");
      assert.strictEqual(session.patrols[0]?.forgottenReportsRecovered, 1);
      const scoped = (yield* read("audit-scopes", BridgeAudit)).data;
      assert.deepEqual(
        scoped.sessions.map((row) => [row.scoped, row.scopeLabel]),
        [[true, "Sample scope"]],
      );
      assert.isNull(scoped.scope);
      const ruled = (yield* read("audit-with-rule", BridgeAudit)).data;
      assert.strictEqual(ruled.selected?.categories[0]?.rule?.scope, "project");
      assert.strictEqual(ruled.usage.items[0]?.ruleId, ruled.rules.items[0]?.ruleId);
      const damaged = (yield* read("audit-damaged-rules", BridgeAudit)).data;
      assert.deepEqual([damaged.rules.status, damaged.rules.digest], ["damaged", null]);
      const revoked = (yield* read("audit-rule-revoke", BridgeWriteAnswer)).data.operation;
      assert.isNull((yield* readRuleRevoked(revoked.result)).effective);
    }),
  );

  it.effect("YL-04 reads a recorded review row with missing texts", () =>
    Effect.gen(function* () {
      const later = structuredClone(replies["audit-session"]);
      const bare: Record<string, unknown> = { id: "PD-9", options: [{ label: "Wait" }, 3, null] };
      Reflect.set(later.data.selected, "pendingDecisions", [bare]);
      Reflect.set(later.data.selected.categories[0]!.decisions[0]!, "riskLevel", "extreme");
      const envelope = yield* decodeBridgeEnvelope(JSON.stringify(later));
      const { selected } = yield* decodeBridgeData(BridgeAudit, envelope);
      assert.deepEqual(selected?.pendingDecisions[0]?.options, ["Wait", "3"]);
      assert.strictEqual(selected?.pendingDecisions[0]?.riskReason, "");
      assert.strictEqual(selected?.categories[0]?.decisions[0]?.riskLevel, "unknown");
      assert.strictEqual(selected?.categories[0]?.decisions[1]?.riskLevel, "medium");
    }),
  );

  it.effect("YL-04 reads the retry store, blind results and files", () =>
    Effect.gen(function* () {
      const empty = yield* read("retry-empty", BridgeRetry);
      assert.strictEqual(empty.envelope.status, "empty");
      const damaged = yield* read("retry-damaged", BridgeRetry);
      assert.strictEqual(damaged.envelope.status, "damaged");
      assert.isNull(damaged.envelope.revision);
      const blind = (yield* read("retry-blind-results", BridgeRetry)).data.sessions[0];
      assert.isFalse(blind?.revealed);
      assert.deepEqual(
        blind?.candidates.map((row) => [row.model, row.threadId]),
        [
          [null, null],
          [null, null],
        ],
      );
      const { files } = (yield* read("retry-files", BridgeRetryFiles)).data;
      assert.isTrue(files.some((file) => file.added === null));
      assert.isFalse(files.some((file) => file.change === "unknown"));
      for (const [name, state, offers] of [
        ["retry-resumable", "resumable", ["resume", "cancel"]],
        ["retry-uncertain", "uncertain", ["finalize", "abandon"]],
        ["retry-adopted-cleanup", "adopted", ["cleanup"]],
      ] as const) {
        const session = (yield* read(name, BridgeRetry)).data.sessions[0];
        assert.strictEqual(session?.adoption?.state, state);
        assert.deepEqual(session?.adoption?.offers, offers);
      }
    }),
  );

  it.effect("YL-04 reads a plan, whose text is the one that the page makes itself", () =>
    Effect.gen(function* () {
      for (const name of ["retry-plan", "operation-found"] as const) {
        const { operation } = (yield* read(name, BridgeOperation)).data;
        assert.strictEqual(operation.state, "completed");
        const planned = yield* readPlannedSession(operation.result);
        assert.strictEqual(planned.instruction.kind, "compose");
        assert.strictEqual(planned.instruction.text, retryInstruction(planned.sessionId));
      }
    }),
  );

  it.effect("YL-04 reads adoptions and refused writes", () =>
    Effect.gen(function* () {
      const prepared = (yield* read("adopt-prepare", BridgeAdoptionPreparation)).data;
      assert.deepEqual(
        [prepared.preview.kind, prepared.preview.keepOthers, prepared.preview.others.length],
        ["adopt", true, 1],
      );
      const resume = (yield* read("adopt-prepare-resume", BridgeAdoptionPreparation)).data;
      assert.strictEqual(resume.preview.kind, "resume");
      for (const [name, state, adoption] of [
        ["operation-resumable", "interrupted", "resumable"],
        ["operation-uncertain", "uncertain", "uncertain"],
        ["operation-adopted-cleanup", "completed", "adopted"],
        ["operation-unchanged", "failed", "unchanged"],
      ] as const) {
        const { operation } = (yield* read(name, BridgeOperation)).data;
        const result = yield* readAdoptionResult(operation.result);
        assert.deepEqual([operation.state, result.state], [state, adoption]);
      }
      const refused = (yield* read("retry-state-changed", BridgeWriteAnswer)).data.operation;
      assert.deepEqual([refused.state, refused.error?.code], ["refused", "state_changed"]);
      const dispatcher = (yield* read("models-dispatcher-refused", BridgeWriteAnswer)).data;
      assert.strictEqual(dispatcher.operation.error?.code, "dispatcher_context");
      assert.isString(dispatcher.link);
      for (const name of ["adopt-confirmation-invalid", "operation-unknown"] as const) {
        const envelope = yield* decodeBridgeEnvelope(JSON.stringify(replies[name]));
        assert.isNull(envelope.data);
        assert.isDefined(envelope.error);
      }
    }),
  );

  it.effect("YL-04 reads the models of every layer and a partly saved change", () =>
    Effect.gen(function* () {
      const { data } = yield* read("models", BridgeModels);
      assert.sameMembers(Object.keys(data.effective), [...MODEL_ROLES]);
      assert.strictEqual(data.effective.HOST?.origin, "project");
      assert.isArray(data.effective.DESIGNERS?.value);
      const without = (yield* read("models-no-catalog", BridgeModels)).data;
      assert.strictEqual(without.catalogStatus, "missing");
      assert.isNull(without.effective.HOST?.available);
      assert.strictEqual((yield* read("models-lead", BridgeModels)).data.scope.role, "lead");
      const { presets } = (yield* read("models-with-preset", BridgeModels)).data;
      assert.lengthOf(Object.keys(presets), 1);
      for (const [name, models, uiDesign] of [
        ["models-save-partly-models", "completed", "refused"],
        ["models-save-partly-design", "refused", "completed"],
      ] as const) {
        const { operation } = (yield* read(name, BridgeWriteAnswer)).data;
        const { parts } = yield* readSavedParts(operation.result);
        assert.deepEqual([parts.models.state, parts.uiDesign.state], [models, uiDesign]);
      }
      const runsOnly = (yield* read("facts-runs-only", BridgeFactsAccepted)).data;
      assert.isNull(runsOnly.catalog);
      assert.isNotNull(runsOnly.runs);
    }),
  );
});
