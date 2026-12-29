import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";

import type { Deliveries } from "../delivery/deliveries";
import type { CleanupTask, SubmitResult } from "../delivery/delivery";
import { prepareSettle } from "../delivery/instructions";
import type { ModuleAccess } from "../delivery/moduleAccess";
import type { WrapUp } from "./wrapUp";

/** One confirmation stands for several tasks, but each has its own message. */
export const makeWrapUp = Effect.fnUntraced(function* (
  deliveries: Deliveries,
  modules: ModuleAccess,
) {
  const runFork = yield* FiberSet.makeRuntime<never>();

  const report = (
    onResult: (task: CleanupTask, result: SubmitResult) => void,
    task: CleanupTask,
    result: SubmitResult,
  ) =>
    Effect.sync(() => onResult(task, result)).pipe(
      Effect.catchDefect(() => Effect.logError("The page could not show a wrap-up result.")),
    );

  return {
    look: (task) =>
      prepareSettle(modules, task).pipe(
        Effect.map(({ preview }) => ({ status: "ready", preview }) as const),
        Effect.catch((result) => Effect.succeed(result)),
      ),
    start: (confirmed, onResult) =>
      Effect.suspend(() => {
        const done = Deferred.makeUnsafe<void>();
        runFork(
          Effect.forEach(
            confirmed,
            ({ task, preview, shownAttempt }) =>
              deliveries
                .submit({ kind: "settle", task, preview, shownAttempt })
                .pipe(Effect.flatMap((result) => report(onResult, task, result))),
            { discard: true },
          ).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
        );
        return Deferred.await(done);
      }),
  } satisfies WrapUp;
});
