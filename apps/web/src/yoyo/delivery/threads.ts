import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Why a conversation can't take a message now. */
export type ClosedGate =
  /** The local environment is not connected, may not be operated, or its thread did not load. */
  | "offline"
  /** Unknown, deleted, archived or moved to another machine. */
  | "thread_unavailable"
  /** It waits for an approval or an answer of the user. */
  | "waiting_for_user"
  /** Stopped messages wait in its queue, and a new message would release them. */
  | "queue_held"
  /** A stop is running, or its worktree is being prepared. */
  | "thread_busy"
  /** The hub works, and it refuses a queued confirmation or a queued answer to a changed item. */
  | "hub_working";

export type ThreadGate =
  | {
      readonly open: true;
      /** A run is active or queued, so the message would wait. */
      readonly working: boolean;
      /** The newest run. Another one says that a round was made, also if it has ended. */
      readonly lastRun: string | null;
    }
  | { readonly open: false; readonly reason: Exclude<ClosedGate, "hub_working"> };

export type MessageLookup =
  /** The thread could not be loaded. */
  | { readonly status: "unreadable" }
  /** Not in the loaded history. It can still exist. */
  | { readonly status: "missing" }
  | {
      readonly status: "found";
      readonly text: string;
      readonly run: {
        readonly state: "queued" | "active" | "ended";
        /** Milliseconds since the epoch, if the run has ended. */
        readonly endedAt: number | null;
      } | null;
    };

/** The raw error of T3's `startTurn`. `sendFailure` in `delivery.ts` reads it. */
export class MessageNotConfirmed extends Schema.TaggedError<MessageNotConfirmed>()(
  "MessageNotConfirmed",
  { cause: Schema.Defect() },
) {}

/** Everything that a delivery asks of T3's conversations on this machine. */
export class YoyoThreads extends Context.Service<
  YoyoThreads,
  {
    /** Null until T3 knows its local environment. */
    readonly environmentId: Effect.Effect<string | null>;
    /** Loads the thread if needed, for at most 10 seconds. */
    readonly gate: (threadId: string) => Effect.Effect<ThreadGate>;
    /** T3's normal send path: queued, without a draft, a model or an automatic resend. */
    readonly send: (message: {
      readonly threadId: string;
      readonly text: string;
      readonly commandId: string;
      readonly messageId: string;
    }) => Effect.Effect<void, MessageNotConfirmed>;
    readonly find: (threadId: string, messageId: string) => Effect.Effect<MessageLookup>;
  }
>()("@t3tools/web/yoyo/delivery/threads/YoyoThreads") {}
