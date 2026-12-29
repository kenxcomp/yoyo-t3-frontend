import type { CompanionMessage, YoyoContexts } from "@t3tools/yoyo-link/companion";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

/** A click often follows a harmless change of another conversation. The bridge runs Git for each. */
const CONFIRMED_WITHIN = "10 seconds";

/** By conversation. */
type Folders = ReadonlyMap<string, string>;

/** What the bridge is proven to have of the contexts that one link has sent. */
export const makeRegistration = () => {
  let count = 0;
  /** The folders of the last message. */
  let sent: Folders = new Map();
  /** Those of them that the bridge has. Null until it says so. */
  let registered: Folders | null = null;
  let isOver = false;
  let decided = Deferred.makeUnsafe<void>();

  const settle = () => {
    Deferred.doneUnsafe(decided, Effect.void);
  };
  /** Contexts that are sent meanwhile need a confirmation of their own. */
  const latest: Effect.Effect<Folders | null> = Effect.suspend(() =>
    registered !== null || isOver
      ? Effect.succeed(registered)
      : Deferred.await(decided).pipe(Effect.andThen(latest)),
  );

  return {
    /** Must run in the order of the messages. */
    noteSent: ({ threads }: YoyoContexts) => {
      count += 1;
      sent = new Map(threads.map(({ threadId, checkout }) => [threadId, checkout]));
      if (registered !== null) decided = Deferred.makeUnsafe<void>();
      registered = null;
    },
    confirm: (message: Extract<CompanionMessage, { readonly type: "registered" }>) => {
      if (message.count !== count) return;
      const missing = new Set(message.missing);
      registered = new Map([...sent].filter(([threadId]) => !missing.has(threadId)));
      settle();
    },
    /** The link is closed, so nothing is confirmed any more. */
    end: () => {
      isOver = true;
      registered = null;
      settle();
    },
    /** The folder in which the bridge has this conversation. Null without proof. */
    folderOf: (threadId: string): Effect.Effect<string | null> =>
      latest.pipe(
        Effect.timeoutOrElse({
          duration: CONFIRMED_WITHIN,
          orElse: () => Effect.succeed<Folders | null>(null),
        }),
        Effect.map((folders) => folders?.get(threadId) ?? null),
      ),
  };
};
