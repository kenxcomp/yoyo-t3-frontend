import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { BridgeInstruction, decodeBridgeData, decodeBridgeEnvelope } from "./bridge.ts";
import { BridgeGroups, BridgeSettlePreparation } from "./groups.ts";
import { BridgeHub, BridgeReplyPreparation } from "./hub.ts";
import replies from "./modules.replies.json" with { type: "json" };

type Reply = keyof typeof replies;

const read = <A, I>(name: Reply, schema: Schema.Codec<A, I>) =>
  Effect.gen(function* () {
    const envelope = yield* decodeBridgeEnvelope(JSON.stringify(replies[name]));
    return { envelope, data: yield* decodeBridgeData(schema, envelope) };
  });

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
});
