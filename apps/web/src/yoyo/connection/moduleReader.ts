import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";

import type { ModuleName, ModuleRead } from "../delivery/moduleAccess";
import type { BridgeConnection } from "./bridgeConnection";
import type { YoyoConnectionView } from "./model";
import { readGroups, readHubModule } from "./moduleRoutes";
import type { ReadyConnection } from "./sessionConnection";

const WATCH_EVERY = "15 seconds";

const isSameContent = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

interface Lane {
  running: boolean;
  /** Everyone who has asked during the running read waits for the same next one. */
  next: Deferred.Deferred<ModuleRead | null> | null;
}

/** Reads the modules of the page: for a visible page, on request and for the deliveries. */
export const makeModuleReader = Effect.fnUntraced(function* (connection: {
  readonly ready: () => ReadyConnection | null;
  readonly updateView: (
    of: BridgeConnection,
    change: Partial<YoyoConnectionView>,
  ) => Effect.Effect<void>;
}) {
  const runFork = yield* FiberSet.makeRuntime<never>();
  const lanes: Record<ModuleName, Lane> = {
    hub: { running: false, next: null },
    groups: { running: false, next: null },
  };
  const observers: Array<(read: ModuleRead) => Effect.Effect<void>> = [];
  let watched: ModuleName | null = null;
  let watcher: Fiber.Fiber<void> | null = null;

  const observe = (read: ModuleRead) =>
    Effect.forEach(observers, (observer) => observer(read), { discard: true });

  const readNow = Effect.fnUntraced(
    function* (module: ModuleName) {
      const ready = connection.ready();
      if (ready === null) return null;
      const { bridge } = ready;
      const startedAt = yield* Clock.currentTimeMillis;
      const read: ModuleRead =
        module === "hub"
          ? { module, summary: yield* readHubModule(bridge), startedAt }
          : { module, summary: yield* readGroups(bridge), startedAt };
      const current = connection.ready();
      if (current === null || current.bridge !== bridge) return null;
      if (!isSameContent(current.view[module], read.summary)) {
        yield* connection.updateView(
          bridge,
          read.module === "hub" ? { hub: read.summary } : { groups: read.summary },
        );
      }
      yield* observe(read);
      return read;
    },
    Effect.catchTags({ YoyoRequestError: () => Effect.succeed(null) }),
    Effect.catchDefect(() =>
      Effect.logError("A read of a Yoyo module failed unexpectedly.").pipe(Effect.as(null)),
    ),
  );

  const start = (module: ModuleName, done: Deferred.Deferred<ModuleRead | null>) => {
    const lane = lanes[module];
    lane.running = true;
    runFork(
      readNow(module).pipe(
        Effect.flatMap((read) =>
          Effect.sync(() => {
            const { next } = lane;
            lane.next = null;
            lane.running = false;
            if (next !== null) start(module, next);
            Deferred.doneUnsafe(done, Effect.succeed(read));
          }),
        ),
      ),
    );
  };

  /** A read that starts after this call. Null if there is no connection, or it was lost. */
  const read = (module: ModuleName) =>
    Effect.suspend(() => {
      if (connection.ready() === null) return Effect.succeed(null);
      const lane = lanes[module];
      if (lane.running) {
        lane.next ??= Deferred.makeUnsafe();
        return Deferred.await(lane.next);
      }
      const done = Deferred.makeUnsafe<ModuleRead | null>();
      start(module, done);
      return Deferred.await(done);
    });

  const restart = (first: "at_once" | "later") => {
    watcher?.interruptUnsafe();
    watcher = null;
    const module = watched;
    if (module === null || connection.ready() === null) return;
    watcher = runFork(
      Effect.gen(function* () {
        if (first === "later") yield* Effect.sleep(WATCH_EVERY);
        while (connection.ready() !== null) {
          yield* read(module);
          yield* Effect.sleep(WATCH_EVERY);
        }
      }),
    );
  };

  return {
    read,
    watch: (module: ModuleName | null) =>
      Effect.sync(() => {
        watched = module;
        restart("at_once");
      }),
    listen: (observer: (read: ModuleRead) => Effect.Effect<void>) => {
      observers.push(observer);
    },
    /** A connection became ready. Its attempt has already read the hub. */
    connected: (hubStartedAt: number) => {
      const ready = connection.ready();
      if (ready === null) return;
      restart(watched === "hub" ? "later" : "at_once");
      runFork(observe({ module: "hub", summary: ready.view.hub, startedAt: hubStartedAt }));
    },
  };
});
