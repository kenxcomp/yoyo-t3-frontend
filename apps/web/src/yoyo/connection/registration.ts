import type { BridgeContexts } from "@t3tools/yoyo-link/bridge";
import type { CompanionMessage, YoyoContexts } from "@t3tools/yoyo-link/companion";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

/**
 * The limit of a click for the confirmation and the read after it, together. A click often follows
 * a harmless change of another conversation, and the bridge runs Git for each.
 */
const PROVEN_WITHIN = "10 seconds";

/** By conversation. */
type Folders = ReadonlyMap<string, string>;

/** The folder that T3 has sent, and the checkout that the bridge listed right after its word. */
export interface ProvenPlace {
  readonly folder: string;
  readonly checkoutId: string | null;
}

const withinLimit = <A>(wait: Effect.Effect<A | null>) =>
  wait.pipe(
    Effect.timeoutOrElse({
      duration: PROVEN_WITHIN,
      orElse: () => Effect.succeed<A | null>(null),
    }),
  );

/** What the bridge is proven to have of the contexts that one link has sent. */
export const makeRegistration = () => {
  let count = 0;
  /** The folders of the last message. */
  let sent: Folders = new Map();
  /** Those of them that the bridge has. Null until it says so. */
  let registered: Folders | null = null;
  /** Null until the contexts were read after that word. */
  let places: ReadonlyMap<string, ProvenPlace> | null = null;
  let isOver = false;
  let changed = Deferred.makeUnsafe<void>();

  const announce = () => {
    const before = changed;
    changed = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(before, Effect.void);
  };
  /** Contexts that are sent meanwhile need a proof of their own. */
  const latest = <A>(proof: () => A | null): Effect.Effect<A | null> =>
    Effect.suspend(() => {
      const found = proof();
      return found !== null || isOver
        ? Effect.succeed(found)
        : Deferred.await(changed).pipe(Effect.andThen(latest(proof)));
    });

  /** The folder in which the bridge has this conversation. Null without proof. */
  const folderOf = (threadId: string): Effect.Effect<string | null> =>
    withinLimit(latest(() => registered)).pipe(
      Effect.map((folders) => folders?.get(threadId) ?? null),
    );

  return {
    /** Must run in the order of the messages. */
    noteSent: ({ threads }: YoyoContexts) => {
      count += 1;
      sent = new Map(threads.map(({ threadId, checkout }) => [threadId, checkout]));
      registered = null;
      places = null;
    },
    /** False if other contexts were sent since then. */
    confirm: (message: Extract<CompanionMessage, { readonly type: "registered" }>): boolean => {
      if (message.count !== count) return false;
      const missing = new Set(message.missing);
      registered = new Map([...sent].filter(([threadId]) => !missing.has(threadId)));
      announce();
      return true;
    },
    /**
     * Must run before the contexts are read, and what it gives takes them. Null if no confirmation
     * waits for its read.
     */
    beginListing: (): ((contexts: BridgeContexts) => void) | null => {
      const folders = registered;
      if (folders === null || places !== null) return null;
      return ({ repositories }) => {
        if (registered !== folders || places !== null) return;
        const listed = new Map(
          repositories.flatMap(({ checkouts }) =>
            checkouts.flatMap(({ checkoutId, threads }) =>
              threads.map((threadId) => [threadId, checkoutId] as const),
            ),
          ),
        );
        places = new Map(
          [...folders].map(([threadId, folder]) => [
            threadId,
            { folder, checkoutId: listed.get(threadId) ?? null },
          ]),
        );
        announce();
      };
    },
    /** The link is closed, so nothing is confirmed any more. */
    end: () => {
      isOver = true;
      registered = null;
      places = null;
      announce();
    },
    folderOf,
    /** Null without proof. A conversation that the bridge has skipped does not wait for the read. */
    placeOf: (threadId: string): Effect.Effect<ProvenPlace | null> =>
      withinLimit(
        folderOf(threadId).pipe(
          Effect.flatMap((folder) =>
            folder === null ? Effect.succeed(null) : latest(() => places),
          ),
          Effect.map((proven) => proven?.get(threadId) ?? null),
        ),
      ),
  };
};
export type Registration = ReturnType<typeof makeRegistration>;
