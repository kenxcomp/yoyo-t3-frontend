import type { BridgeRetry } from "@t3tools/yoyo-link/retry";
import * as Effect from "effect/Effect";

import type { PublishedFacts } from "../connection/model";
import type { ModuleReader } from "../connection/moduleReader";
import type { SessionConnection } from "../connection/sessionConnection";
import { readModels } from "../connection/targetRoutes";
import type { ThreadPlaces } from "../connection/threadPlaces";
import { isReadable } from "../delivery/moduleAccess";
import type { YoyoThreads } from "../delivery/threads";
import { isSameTarget, isTaskInPlace, type RetryTarget } from "../target/target";
import type { NextStep } from "./operations";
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

  const requireIdle = Effect.fnUntraced(function* (threadId: string): Effect.fn.Return<void, Stop> {
    const gate = yield* threads.gate(threadId);
    if (!gate.open || gate.working) return yield* stop("changed");
  });

  /** An adoption changes the code under a conversation that works. A held queue does not run. */
  const requireNoWork = Effect.fnUntraced(function* (
    threadId: string,
  ): Effect.fn.Return<void, Stop> {
    const gate = yield* threads.gate(threadId);
    const isIdle = gate.open ? !gate.working : gate.reason === "queue_held";
    if (!isIdle) return yield* stop("changed");
  });

  /** The bridge reads or changes the code in this checkout, so the conversation must work there. */
  const requirePlace = Effect.fnUntraced(function* (
    target: RetryTarget,
  ): Effect.fn.Return<void, Stop> {
    const place = yield* places.placeAt(target);
    if (place === null) return yield* stop("not_now");
    if (place.proof === "unknown") return yield* stop("unplaced");
    if (place.proof === "elsewhere") return yield* stop("changed");
  });

  /** Directly before each request that reads or changes the code of the conversation. */
  const requireCode = Effect.fnUntraced(function* ({
    target,
    change,
  }: RetryWrite): Effect.fn.Return<void, Stop> {
    if (change.action === "snapshot.create") yield* requireIdle(target.threadId);
    else if (change.action !== "adopt.confirm") return;
    else if (changesCode(change.params.kind)) yield* requireNoWork(target.threadId);
    yield* requirePlace(target);
  });

  /** Gives the revision that the bridge compares again under its lock. */
  const checkRetry = Effect.fnUntraced(function* (
    request: RetryWrite,
  ): Effect.fn.Return<string, Stop> {
    const { target, change } = request;
    if (change.action === "adopt.confirm") {
      yield* requireCode(request);
      return change.prepared.expected;
    }
    if (change.action === "snapshot.create") {
      yield* requireFacts(target.checkoutId, target.threadId, "runs");
    }
    const revision = yield* readUnchanged(target, (now) => isSeenPartUnchanged(change, now));
    yield* requireCode(request);
    return revision;
  });

  /** Since the first request the conversation can have moved or begun to work. */
  const beforeRepeat = (request: WriteRequest): Effect.Effect<NextStep> =>
    request.module === "retry"
      ? requireCode(request).pipe(
          Effect.match({ onFailure: () => "look" as const, onSuccess: () => "repeat" as const }),
        )
      : Effect.succeed("repeat");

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
    requireFacts,
    requirePlace,
    readUnchanged,
    beforeRepeat,
    /** The checks after `requireShown`. Gives the `expected` of the body. */
    prepare: (request: WriteRequest): Effect.Effect<string, Stop> => {
      switch (request.module) {
        case "review":
          return Effect.succeed(request.expected);
        case "retry":
          return checkRetry(request);
        case "models":
          return checkModels(request);
      }
    },
  };
};
export type WriteChecks = ReturnType<typeof makeWriteChecks>;
