import type { SettlePreview } from "@t3tools/yoyo-link/groups";
import type * as Effect from "effect/Effect";

import type { CleanupLook, CleanupTask, SubmitResult } from "../delivery/delivery";

/** A task whose preview was on the page when the user confirmed. */
export interface ConfirmedCleanup {
  readonly task: CleanupTask;
  readonly preview: SettlePreview;
  readonly shownAttempt: number;
}

/** One confirmation for several tasks, each with its own check, message and record. */
export interface WrapUp {
  /** What the cleanup of one task would remove. Its confirmation is not used later. */
  readonly look: (task: CleanupTask) => Effect.Effect<CleanupLook>;
  /**
   * One task after another. A difference or a refusal stops only that task. It goes on if the
   * page is left. `onResult` is called once for each task, in order.
   */
  readonly start: (
    confirmed: ReadonlyArray<ConfirmedCleanup>,
    onResult: (task: CleanupTask, result: SubmitResult) => void,
  ) => Effect.Effect<void>;
}
