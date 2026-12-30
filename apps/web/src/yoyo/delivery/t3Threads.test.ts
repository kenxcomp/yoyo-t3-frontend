import { CommandId, EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { useComposerDraftStore } from "../../composerDraftStore";
import { makeT3Threads, type LocalThread, type T3ThreadAccess } from "./t3Threads";

const thread = {
  runtimeMode: "approval-required",
  interactionMode: "plan",
  available: true,
  waitsForUser: false,
  busy: false,
  messages: [],
  runs: [],
} satisfies LocalThread;

it.effect("YD-10 reports a request that a closed connection interrupts as not confirmed", () =>
  Effect.gen(function* () {
    const port = makeT3Threads({
      environmentId: () => EnvironmentId.make("interrupted-environment"),
      canOperate: () => true,
      readThread: () => Effect.succeed(thread),
      startTurn: () => Effect.interrupt,
    });
    const error = yield* Effect.flip(
      port.send({ threadId: "hub", commandId: "yoyo-c", messageId: "yoyo-m", text: "Yes." }),
    );
    expect(error._tag).toBe("MessageNotConfirmed");
  }),
);

it.effect("YD-10 the gate names the newest run in whatever order T3 has them", () =>
  Effect.gen(function* () {
    const run = { userMessageId: null, state: "ended", held: false, endedAt: 1 } as const;
    const runs = [2, 3, 1].map((ordinal) => ({ ...run, id: `run-${ordinal}`, ordinal }));
    const port = makeT3Threads({
      environmentId: () => EnvironmentId.make("gate-environment"),
      canOperate: () => true,
      readThread: () => Effect.succeed({ ...thread, runs }),
      startTurn: () => Effect.void,
    });
    expect(yield* port.gate("recent")).toEqual({ open: true, working: false, lastRun: "run-3" });
  }),
);

it.effect("YD-11 dispatches the full queued turn and preserves the thread's composer draft", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("draft-test-environment");
    const threadId = ThreadId.make("draft-test-thread");
    const threadRef = scopeThreadRef(environmentId, threadId);
    const store = useComposerDraftStore.getState();
    const calls: Array<Parameters<T3ThreadAccess["startTurn"]>[0]> = [];
    const port = makeT3Threads({
      environmentId: () => environmentId,
      canOperate: (environment) => environment === environmentId,
      readThread: (environment, id) =>
        Effect.succeed(environment === environmentId && id === threadId ? thread : "unknown"),
      startTurn: (call) =>
        Effect.sync(() => {
          calls.push(call);
        }),
    });
    const commandId = CommandId.make("yoyo-c-test");
    const messageId = MessageId.make("yoyo-m-test");
    const text = "  Confirm the release.\nKeep this line as written.  ";
    store.setPrompt(threadRef, "A private unsent composer draft");
    try {
      const draft = structuredClone(store.getComposerDraft(threadRef));
      expect(draft).toMatchObject({ prompt: "A private unsent composer draft" });
      yield* port.send({ threadId, commandId, messageId, text });
      expect(calls).toStrictEqual([
        {
          environmentId,
          input: {
            threadId,
            commandId,
            message: { messageId, role: "user", text, attachments: [] },
            dispatchMode: "queue",
            resendAfterSocketLoss: false,
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
          },
        },
      ]);
      expect(useComposerDraftStore.getState().getComposerDraft(threadRef)).toEqual(draft);
    } finally {
      store.clearDraftThread(threadRef);
    }
  }),
);
