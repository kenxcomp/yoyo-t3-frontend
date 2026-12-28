import type { CompanionLocale } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type ApprovalAnswer = "allowed" | "declined" | "timed_out";

export class ApprovalDialogError extends Schema.TaggedError<ApprovalDialogError>()(
  "ApprovalDialogError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The approval dialog could not be shown.";
  }
}

export class ApprovalDialog extends Context.Service<
  ApprovalDialog,
  {
    /** Interrupting it dismisses the dialog. */
    readonly ask: (input: {
      readonly code: string;
      readonly locale: CompanionLocale;
    }) => Effect.Effect<ApprovalAnswer, ApprovalDialogError>;
  }
>()("@t3tools/yoyo-companion/ApprovalDialog") {}
