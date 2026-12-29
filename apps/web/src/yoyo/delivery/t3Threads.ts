import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type { EnvironmentId, ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { YoyoThreads } from "./threads";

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

/** The real port. No other file of the Yoyo page starts a turn. */
export const makeT3Threads = (_access: T3ThreadAccess): YoyoThreads["Service"] => ({
  environmentId: Effect.succeed(null),
  gate: () => Effect.succeed({ open: false, reason: "offline" }),
  send: () => Effect.void,
  find: () => Effect.succeed({ status: "unreadable" }),
});
