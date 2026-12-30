import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import { CommandId, type EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

import {
  type ClosedGate,
  type MessageLookup,
  MessageNotConfirmed,
  type ThreadGate,
  type YoyoThreads,
} from "./threads";

/** What the gate and the look-up need of one conversation of this machine. */
export interface LocalThread {
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  /** False if it is deleted, archived or moved to another machine. */
  readonly available: boolean;
  /** An approval or a question waits for the user. */
  readonly waitsForUser: boolean;
  /** Its worktree is being prepared, or a stop is running. */
  readonly busy: boolean;
  readonly messages: ReadonlyArray<{ readonly id: string; readonly text: string }>;
  readonly runs: ReadonlyArray<{
    readonly id: string;
    readonly ordinal: number;
    readonly userMessageId: string | null;
    readonly state: "queued" | "active" | "ended";
    /** The queue does not go on without the user. */
    readonly held: boolean;
    readonly endedAt: number | null;
  }>;
}

/** The parts of T3's client state behind the port. `t3ThreadAccess.ts` has the real ones. */
export interface T3ThreadAccess {
  readonly environmentId: () => EnvironmentId | null;
  /** The environment is live, and this client may operate it. */
  readonly canOperate: (environmentId: EnvironmentId) => boolean;
  /** `unknown` if T3 has no such thread, `not_loaded` after 10 seconds without its detail. */
  readonly readThread: (
    environmentId: EnvironmentId,
    threadId: string,
  ) => Effect.Effect<LocalThread | "unknown" | "not_loaded">;
  /** `threadEnvironment.startTurn`. */
  readonly startTurn: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: StartThreadTurnInput;
  }) => Effect.Effect<unknown, unknown>;
}

/** The latest state of a conversation, or why there is none to work with. */
const readLocal = Effect.fnUntraced(function* (access: T3ThreadAccess, threadId: string) {
  const environmentId = access.environmentId();
  if (environmentId === null) return "offline" as const;
  const thread = yield* access.readThread(environmentId, threadId);
  return thread === "not_loaded" ? "offline" : { environmentId, thread };
});

const isOpenRun = ({ state }: LocalThread["runs"][number]) => state !== "ended";
const newestRun = ({ runs }: LocalThread) =>
  runs.reduce<LocalThread["runs"][number] | null>(
    (newest, run) => (newest !== null && newest.ordinal > run.ordinal ? newest : run),
    null,
  );

const startTurn = (access: T3ThreadAccess, target: Parameters<T3ThreadAccess["startTurn"]>[0]) =>
  // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- every error of T3 leaves the outcome open, and `sendFailure` reads what it proves
  access.startTurn(target).pipe(
    Effect.mapError((cause) => new MessageNotConfirmed({ cause })),
    // T3 interrupts the request when the connection closes, and that is no answer either.
    Effect.catchCauseIf(Cause.hasInterruptsOnly, () =>
      Effect.fail(new MessageNotConfirmed({ cause: { name: "ConnectionClosed" } })),
    ),
  );

/** The real port. No other file of the Yoyo page starts a turn. */
export const makeT3Threads = (access: T3ThreadAccess): YoyoThreads["Service"] => ({
  environmentId: Effect.sync(access.environmentId),

  gate: Effect.fn("YoyoThreads.gate")(function* (threadId): Effect.fn.Return<ThreadGate> {
    const closed = (reason: Exclude<ClosedGate, "hub_working">): ThreadGate => ({
      open: false,
      reason,
    });
    const before = access.environmentId();
    if (before === null || !access.canOperate(before)) return closed("offline");
    const local = yield* readLocal(access, threadId);
    // The connection can be lost while the thread loads.
    if (local === "offline" || !access.canOperate(local.environmentId)) return closed("offline");
    const { thread } = local;
    if (thread === "unknown" || !thread.available) return closed("thread_unavailable");
    if (thread.waitsForUser) return closed("waiting_for_user");
    if (thread.runs.some(({ held }) => held)) return closed("queue_held");
    if (thread.busy) return closed("thread_busy");
    return {
      open: true,
      working: thread.runs.some(isOpenRun),
      lastRun: newestRun(thread)?.id ?? null,
    };
  }),

  send: Effect.fn("YoyoThreads.send")(function* ({ threadId, text, commandId, messageId }) {
    const local = yield* readLocal(access, threadId);
    if (local === "offline" || local.thread === "unknown") {
      return yield* new MessageNotConfirmed({ cause: { name: "ThreadNotLoaded" } });
    }
    const { runtimeMode, interactionMode } = local.thread;
    yield* startTurn(access, {
      environmentId: local.environmentId,
      input: {
        threadId: ThreadId.make(threadId),
        commandId: CommandId.make(commandId),
        message: { messageId: MessageId.make(messageId), role: "user", text, attachments: [] },
        runtimeMode,
        interactionMode,
        // `auto` would steer into running work, which the hub and a lead refuse.
        dispatchMode: "queue",
        // An automatic resend after a reconnect would skip the gate.
        resendAfterSocketLoss: false,
      },
    });
  }),

  find: Effect.fn("YoyoThreads.find")(
    function* (threadId, messageId): Effect.fn.Return<MessageLookup> {
      const local = yield* readLocal(access, threadId);
      if (local === "offline" || local.thread === "unknown") return { status: "unreadable" };
      const { messages, runs } = local.thread;
      const message = messages.find(({ id }) => id === messageId);
      if (message === undefined) return { status: "missing" };
      const run = runs.findLast(({ userMessageId }) => userMessageId === messageId);
      return {
        status: "found",
        text: message.text,
        run: run === undefined ? null : { state: run.state, endedAt: run.endedAt },
      };
    },
  ),
});
