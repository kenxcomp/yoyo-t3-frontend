import type { CheckoutNames, CompanionMessage, YoyoContexts } from "@t3tools/yoyo-link/companion";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

/**
 * How long a click waits for the confirmation. It often follows a harmless change of another
 * conversation, and the bridge runs Git for each.
 */
const CONFIRMED_WITHIN = "10 seconds";

/** One conversation that the bridge surely has. */
export interface RegisteredThread {
  /** The folder that T3 has sent. */
  readonly folder: string;
  /** The checkout that this folder really is. Null if the companion can't tell. */
  readonly checkout: CheckoutNames | null;
}
/** By conversation. */
export type RegisteredThreads = ReadonlyMap<string, RegisteredThread>;

/** What the bridge is proven to have of the contexts that one link has sent. */
export const makeRegistration = () => {
  let count = 0;
  /** The folders of the last message. */
  let sent: ReadonlyMap<string, string> = new Map();
  /** Those of them that the bridge has. Null until it says so. */
  let registered: RegisteredThreads | null = null;
  let isOver = false;
  let changed = Deferred.makeUnsafe<void>();

  const announce = () => {
    const before = changed;
    changed = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(before, Effect.void);
  };
  /** Contexts that are sent meanwhile need a confirmation of their own. */
  const latest: Effect.Effect<RegisteredThreads | null> = Effect.suspend(() =>
    registered !== null || isOver
      ? Effect.succeed(registered)
      : Deferred.await(changed).pipe(Effect.andThen(latest)),
  );

  return {
    /** Must run in the order of the messages. */
    noteSent: ({ threads }: YoyoContexts) => {
      count += 1;
      sent = new Map(threads.map(({ threadId, checkout }) => [threadId, checkout]));
      registered = null;
    },
    /** False if other contexts were sent since then. */
    confirm: (message: Extract<CompanionMessage, { readonly type: "registered" }>): boolean => {
      if (message.count !== count) return false;
      const missing = new Set(message.missing);
      const places = new Map(
        message.places.flatMap(({ threads, ...checkout }) =>
          threads.map((threadId) => [threadId, checkout] as const),
        ),
      );
      registered = new Map(
        [...sent]
          .filter(([threadId]) => !missing.has(threadId))
          .map(([threadId, folder]) => [
            threadId,
            { folder, checkout: places.get(threadId) ?? null },
          ]),
      );
      announce();
      return true;
    },
    /** The link is closed, so nothing is confirmed any more. */
    end: () => {
      isOver = true;
      registered = null;
      announce();
    },
    /** What the bridge has of the contexts that were sent last. Null if it does not say so in time. */
    confirmed: latest.pipe(
      Effect.timeoutOrElse({
        duration: CONFIRMED_WITHIN,
        orElse: () => Effect.succeed<RegisteredThreads | null>(null),
      }),
    ),
  };
};
export type Registration = ReturnType<typeof makeRegistration>;
