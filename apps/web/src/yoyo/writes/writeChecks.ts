import type { BridgeRetry } from "@t3tools/yoyo-link/retry";
import * as Effect from "effect/Effect";

import type { PublishedFacts } from "../connection/model";
import type { ModuleReader } from "../connection/moduleReader";
import type { SessionConnection } from "../connection/sessionConnection";
import { readModels } from "../connection/targetRoutes";
import type { ThreadPlaces } from "../connection/threadPlaces";
import { isReadable } from "../delivery/moduleAccess";
import type { ThreadGate, YoyoThreads } from "../delivery/threads";
import { isSameTarget, isTaskInPlace, type RetryTarget } from "../target/target";
import { isSeenPartUnchanged } from "./seenRetry";
import {
  changesCode,
  type ModelsWrite,
  type RetryWrite,
  type WriteOutcome,
  type WriteRequest,
} from "./write";

/** What the writes need of the session. */
export interface WritePorts {
  readonly connection: Pick<SessionConnection, "ready" | "state">;
  readonly reader: ModuleReader;
  readonly places: ThreadPlaces;
  readonly threads: YoyoThreads["Service"];
  readonly publishFacts: (target: {
    readonly checkoutId: string;
    readonly threadId: string;
  }) => Effect.Effect<PublishedFacts>;
}

type Stop = Extract<
  WriteOutcome,
  { readonly status: "reload" | "facts" | "changed" | "not_now" | "dispatcher" | "unplaced" }
>;
const stop = (status: Exclude<Stop["status"], "dispatcher">) => Effect.fail<Stop>({ status });

/** One action that reads or changes the code of a conversation. */
interface CodeUse<Noted, E> {
  readonly target: RetryTarget;
  /** The folder on the screen, if the click is also about that one. */
  readonly shownFolder?: string | null;
  /** What a conversation that does not rest gives. Null if it may work meanwhile. */
  readonly refuse: ((gate: ThreadGate) => E) | null;
  readonly facts: "catalog" | "runs" | "both" | null;
  /** The revision of a preparation, or whether the data from just now still fits the click. */
  readonly expected: string | ((now: BridgeRetry) => boolean);
  /** Notes the request that follows. `folder` is the digest of the proven one. */
  readonly note: (request: {
    readonly folder: string;
    readonly expected: string;
  }) => Effect.Effect<Noted, E>;
}

interface Prepared {
  /** The `expected` of the body. */
  readonly expected: string;
  /** Asked before each repeat. False if it is not safe any more. */
  readonly mayRepeat: Effect.Effect<boolean>;
}

/** Every check fails with the outcome of a write of which nothing was sent. */
export const makeWriteChecks = (ports: WritePorts) => {
  const { connection, reader, places, threads } = ports;

  /** The page still shows the read that the click was on, and its bridge instance is ready. */
  const requireShown = Effect.fnUntraced(function* (
    request: Pick<WriteRequest, "instanceId" | "target">,
  ): Effect.fn.Return<void, Stop> {
    const { instanceId, target } = request;
    if (connection.ready()?.bridge.instanceId !== instanceId) return yield* stop("reload");
    const watched = reader.watchedTarget(target.module);
    // One draft can write to several layers, but only the page of the models has one.
    const isOtherLayer =
      reader.shownModule() === "models" &&
      target.module === "models" &&
      watched?.checkoutId === target.checkoutId;
    const isShown = watched !== null && isSameTarget(watched, target);
    if (!isShown && !isOtherLayer) return yield* stop("reload");
  });

  /** The bridge has the facts that the write needs, from just now. */
  const requireFacts = Effect.fnUntraced(function* (
    checkoutId: string,
    threadId: string | null,
    needs: "catalog" | "runs" | "both",
  ): Effect.fn.Return<void, Stop> {
    if (threadId === null) return yield* stop("facts");
    const published = yield* ports.publishFacts({ checkoutId, threadId });
    const isThere =
      published === "published" ||
      (needs === "runs" && published === "runs_only") ||
      (needs === "catalog" && published === "catalog_only");
    if (!isThere) return yield* stop("facts");
  });

  /** The retry data from just now with its revision, if `isUnchanged` accepts it. */
  const readUnchanged = Effect.fnUntraced(function* (
    target: RetryTarget,
    isUnchanged: (now: BridgeRetry) => boolean,
  ): Effect.fn.Return<string, Stop> {
    const read = yield* reader.read(target);
    if (read?.module !== "retry") return yield* stop("not_now");
    const { status, data, revision, complete } = read.summary;
    if (data === null || revision === null || !complete || !isReadable(status)) {
      return yield* stop("not_now");
    }
    return isUnchanged(data) ? revision : yield* stop("changed");
  });

  /** The bridge reads or changes the code in this checkout, so the conversation must work there. */
  const requirePlace = Effect.fnUntraced(function* (
    target: RetryTarget,
    shownFolder?: string | null,
  ): Effect.fn.Return<string, Stop> {
    const place = yield* places.placeAt(target, shownFolder);
    if (place === null) return yield* stop("not_now");
    if (place.proof === "unknown") return yield* stop("unplaced");
    if (place.proof === "elsewhere") return yield* stop("changed");
    return place.folder;
  });

  /**
   * All that must be true directly before a request that uses the code. The same check runs before
   * the first request and before each repeat, and the rounds and the folder must then still be those
   * of the first time.
   */
  const checkOfCode = <Noted, E>(use: CodeUse<Noted, E>): Effect.Effect<Noted, E | Stop> => {
    const { target, refuse } = use;
    const { checkoutId, threadId } = target;
    let rested: { readonly lastRun: string | null } | null = null;
    let proven: string | null = null;
    /** A round that has begun and ended since the first look leaves another newest run. */
    const requireRest = Effect.fnUntraced(function* (): Effect.fn.Return<void, E | Stop> {
      if (refuse === null) return;
      const gate = yield* threads.gate(threadId);
      if (!gate.open || gate.working) return yield* Effect.fail(refuse(gate));
      rested ??= gate;
      if (gate.lastRun !== rested.lastRun) return yield* stop("changed");
    });
    return Effect.gen(function* () {
      yield* requireRest();
      const folder = yield* requirePlace(target, use.shownFolder);
      proven ??= folder;
      if (folder !== proven) return yield* stop("changed");
      if (use.facts !== null) yield* requireFacts(checkoutId, threadId, use.facts);
      const expected =
        typeof use.expected === "string"
          ? use.expected
          : yield* readUnchanged(target, use.expected);
      const noted = yield* use.note({ folder, expected });
      yield* requireRest();
      // Nothing slow may follow.
      if ((yield* places.folderNow(threadId)) !== folder) return yield* stop("changed");
      return noted;
    });
  };

  const REPEATS_ALWAYS = Effect.succeed(true);

  const prepareRetry = Effect.fnUntraced(function* ({
    target,
    change,
  }: RetryWrite): Effect.fn.Return<Prepared, Stop> {
    if (change.action !== "adopt.confirm" && change.action !== "snapshot.create") {
      const expected = yield* readUnchanged(target, (now) => isSeenPartUnchanged(change, now));
      return { expected, mayRepeat: REPEATS_ALWAYS };
    }
    const isMoment = change.action === "snapshot.create";
    const needsRest = isMoment || changesCode(change.params.kind);
    const check = checkOfCode<string, Stop>({
      target,
      refuse: needsRest ? () => ({ status: "changed" }) : null,
      facts: isMoment ? "runs" : null,
      expected: isMoment ? (now) => isSeenPartUnchanged(change, now) : change.prepared.expected,
      note: ({ expected }) => Effect.succeed(expected),
    });
    return { expected: yield* check, mayRepeat: Effect.isSuccess(check) };
  });

  /** Only a thread in the target says to the bridge who asks, so a Dispatcher is found here. */
  const requireRole = Effect.fnUntraced(function* (
    checkoutId: string,
    threadId: string,
  ): Effect.fn.Return<void, Stop> {
    const ready = connection.ready();
    if (ready === null) return yield* stop("not_now");
    const { status, data } = yield* readModels(ready.bridge, {
      module: "models",
      checkoutId,
      threadId,
      taskId: null,
    }).pipe(Effect.catchTags({ YoyoRequestError: () => stop("not_now") }));
    if (data === null || !isReadable(status)) return yield* stop("not_now");
    const { role } = data.scope;
    if (role === "dispatcher")
      return yield* Effect.fail<Stop>({ status: "dispatcher", link: null });
    if (role === "unknown") return yield* stop("not_now");
  });

  const checkModels = Effect.fnUntraced(function* ({
    target,
    conversation,
    task,
    expected,
    change,
  }: ModelsWrite): Effect.fn.Return<string, Stop> {
    const { checkoutId, threadId, taskId } = target;
    if (change.action === "save" || change.action === "preset.save") {
      yield* requireFacts(checkoutId, conversation, "catalog");
    }
    const asker = threadId ?? conversation;
    if (asker !== null) {
      const place = yield* places.placeOf(asker);
      if (place === null) return yield* stop("not_now");
      if (place.checkoutId !== checkoutId) return yield* stop("changed");
    }
    if (threadId === null && conversation !== null) yield* requireRole(checkoutId, conversation);
    if (task !== null || taskId !== null) {
      const read = yield* reader.read({ module: "groups" });
      if (
        read?.module !== "groups" ||
        read.summary.data === null ||
        !isReadable(read.summary.status)
      ) {
        return yield* stop("not_now");
      }
      const isThere =
        task !== null && task.taskId === taskId && isTaskInPlace(read.summary.data, task);
      if (!isThere) return yield* stop("changed");
    }
    return expected;
  });

  return {
    requireShown,
    requirePlace,
    checkOfCode,
    /** The checks after `requireShown`. */
    prepare: (request: WriteRequest): Effect.Effect<Prepared, Stop> => {
      switch (request.module) {
        case "review":
          return Effect.succeed({ expected: request.expected, mayRepeat: REPEATS_ALWAYS });
        case "retry":
          return prepareRetry(request);
        case "models":
          return checkModels(request).pipe(
            Effect.map((expected) => ({ expected, mayRepeat: REPEATS_ALWAYS })),
          );
      }
    },
  };
};
export type WriteChecks = ReturnType<typeof makeWriteChecks>;
