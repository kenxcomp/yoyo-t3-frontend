import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { Operation } from "./operations";
import type { OpenWrite, WriteModule, WriteOutcome } from "./write";

/** The one write of a module that has not ended for the page. */
export interface HeldWrite {
  readonly module: WriteModule;
  readonly action: OpenWrite["action"];
  /** Null until its body is made. */
  operation: Operation | null;
  /** Runs before the lock of an `unknown` write is free, once its outcome is known. */
  onKnown: (outcome: WriteOutcome) => Effect.Effect<void>;
}

/** One write for each module at a time, whoever makes it. */
export const makeWriteLocks = Effect.gen(function* () {
  const state = yield* SubscriptionRef.make<ReadonlyMap<WriteModule, OpenWrite>>(new Map());
  const held = new Map<WriteModule, HeldWrite>();
  const runFork = yield* FiberSet.makeRuntime<never>();

  const show = (write: HeldWrite, phase: OpenWrite["phase"]) =>
    Effect.suspend(() => {
      const { module, action } = write;
      const isShown = SubscriptionRef.getUnsafe(state).get(module)?.phase === phase;
      return isShown || held.get(module) !== write
        ? Effect.void
        : SubscriptionRef.update(state, (open) => new Map(open).set(module, { action, phase }));
    });

  const release = (write: HeldWrite) =>
    Effect.suspend(() => {
      if (held.get(write.module) !== write) return Effect.void;
      held.delete(write.module);
      return SubscriptionRef.update(state, (open) => {
        const next = new Map(open);
        next.delete(write.module);
        return next;
      });
    });

  /**
   * Runs in the scope of the session, so a page that goes away stops nothing halfway. The lock is
   * free after it, unless nobody can say what became of an operation that was sent.
   */
  const run = <A extends { readonly status: string }>(write: HeldWrite, step: Effect.Effect<A>) => {
    type Outcome = A | { readonly status: "not_now" } | { readonly status: "unknown" };
    const done = Deferred.makeUnsafe<Outcome>();
    const isSent = () => write.operation !== null && write.operation.postedAt !== null;
    runFork(
      step.pipe(
        Effect.catchDefect(() =>
          Effect.logError("A Yoyo write failed unexpectedly.").pipe(
            Effect.map((): Outcome => ({ status: isSent() ? "unknown" : "not_now" })),
          ),
        ),
        Effect.tap(({ status }) =>
          status === "unknown" && isSent() ? show(write, "unknown") : release(write),
        ),
        Effect.flatMap((outcome) => Deferred.succeed(done, outcome)),
      ),
    );
    return Deferred.await(done);
  };

  return {
    state,
    show,
    run,
    get: (module: WriteModule): HeldWrite | null => held.get(module) ?? null,
    phaseOf: (module: WriteModule) => SubscriptionRef.getUnsafe(state).get(module)?.phase ?? null,
    /** Null while another write of the module is open. It is taken before anything can wait. */
    take: (module: WriteModule, action: OpenWrite["action"]): HeldWrite | null => {
      if (held.has(module)) return null;
      const write: HeldWrite = { module, action, operation: null, onKnown: () => Effect.void };
      held.set(module, write);
      return write;
    },
  };
});
export type WriteLocks = Effect.Success<typeof makeWriteLocks>;
