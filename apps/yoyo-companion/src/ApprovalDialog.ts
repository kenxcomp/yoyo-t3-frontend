import { COMPANION_LIMITS, type CompanionLocale } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";

import { CommandError, runCommand } from "./command.ts";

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

const TEXT = {
  en: {
    question: "Allow this T3 Code window to connect to Yoyo?",
    advice: "Allow it only if you just opened Yoyo in T3 Code and the page shows the same code.",
    decline: "Don't Allow",
    allow: "Allow",
  },
  "zh-CN": {
    question: "允许这个 T3 Code 窗口连接 Yoyo 吗？",
    advice: "只有在你刚刚在 T3 Code 里打开了 Yoyo，并且页面显示相同的代码时，才选择允许。",
    decline: "不允许",
    allow: "允许",
  },
} as const satisfies Record<CompanionLocale, unknown>;

const GIVE_UP_SECONDS = COMPANION_LIMITS.approvalMs / 1000;
const CODE = /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u;

/** The code is the only part that is not fixed, and it cannot leave its string. */
const dialogScript = (code: string, locale: CompanionLocale) => {
  const text = TEXT[locale];
  return `try
  tell me to activate
end try
try
  set answer to display dialog "${text.question}" & return & return & "${code}" & return & return & "${text.advice}" with title "Yoyo" buttons {"${text.decline}", "${text.allow}"} default button "${text.decline}" cancel button "${text.decline}" with icon caution giving up after ${GIVE_UP_SECONDS}
  if gave up of answer then return "timed_out"
  if button returned of answer is "${text.allow}" then return "allowed"
  return "declined"
on error number -128
  return "declined"
end try
`;
};

const isAnswer = Schema.is(Schema.Literals(["allowed", "declined", "timed_out"]));

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const ask: ApprovalDialog["Service"]["ask"] = Effect.fn("ApprovalDialog.ask")(
    function* ({ code, locale }) {
      const invalid = new CommandError({ program: "osascript", stage: "output" });
      if (!CODE.test(code)) return yield* invalid;
      const { stdout } = yield* runCommand({
        program: "osascript",
        command: "/usr/bin/osascript",
        args: ["-"],
        stdin: dialogScript(code, locale),
        timeout: COMPANION_LIMITS.approvalMs + 5000,
      });
      const answer = stdout.trim();
      return isAnswer(answer) ? answer : yield* invalid;
    },
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.mapError((cause) => new ApprovalDialogError({ cause })),
  );
  return ApprovalDialog.of({ ask });
});

/** The native dialog. It belongs to `osascript`, so ending that process dismisses it. */
export const layer = Layer.effect(ApprovalDialog, make);
