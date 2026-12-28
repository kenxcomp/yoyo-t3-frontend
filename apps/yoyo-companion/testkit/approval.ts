import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ApprovalDialog, type ApprovalAnswer } from "../src/ApprovalDialog.ts";
import { inbox } from "./inbox.ts";

export function controlledApproval() {
  interface Dialog {
    readonly code: string;
    readonly answer: (answer: ApprovalAnswer) => void;
    readonly interrupted: Promise<void>;
  }
  const dialogs: Dialog[] = [];
  const opened = inbox<Dialog>();
  const layer = Layer.succeed(
    ApprovalDialog,
    ApprovalDialog.of({
      ask: Effect.fn("TestApproval.ask")(function* ({ code }) {
        const interruption = Promise.withResolvers<void>();
        return yield* Effect.callback<ApprovalAnswer>((resume) => {
          const dialog = {
            code,
            answer: (answer: ApprovalAnswer) => resume(Effect.succeed(answer)),
            interrupted: interruption.promise,
          };
          dialogs.push(dialog);
          opened.push(dialog);
          return Effect.sync(() => interruption.resolve());
        });
      }),
    }),
  );
  return { layer, dialogs, next: opened.take };
}
