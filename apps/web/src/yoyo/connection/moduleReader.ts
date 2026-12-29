import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";

import type { ModuleName, ModuleRead } from "../delivery/moduleAccess";
import type { YoyoModule } from "../shell/modules";
import { isSameTarget, type ModuleTarget } from "../target/target";
import type { BridgeConnection } from "./bridgeConnection";
import type { ModelsSummary, ReviewSummary, YoyoConnectionView } from "./model";
import { readGroups, readHubModule } from "./moduleRoutes";
import type { ReadyConnection } from "./sessionConnection";
import { readModels, readRetry, readReview } from "./targetRoutes";

const WATCH_EVERY = "15 seconds";

const isSameContent = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

type Asked = { readonly module: ModuleName } | ModuleTarget;
type AnyRead =
  | ModuleRead
  | ({ readonly startedAt: number } & (
      | { readonly module: "review"; readonly summary: ReviewSummary }
      | { readonly module: "models"; readonly summary: ModelsSummary }
    ));

const isTarget = (asked: Asked): asked is ModuleTarget => "checkoutId" in asked;
const isSameAsked = (left: Asked, right: Asked) =>
  isTarget(left) && isTarget(right) ? isSameTarget(left, right) : left.module === right.module;

interface Waiting {
  readonly asked: Asked;
  readonly done: Deferred.Deferred<AnyRead | null>;
}
interface Lane {
  isRunning: boolean;
  /** Everyone who asks for the same during a read waits for the same next one. */
  readonly next: Array<Waiting>;
}
const makeLane = (): Lane => ({ isRunning: false, next: [] });

/** Reads the modules of the page: for a visible page, on request and for the deliveries. */
export const makeModuleReader = Effect.fnUntraced(function* (connection: {
  readonly ready: () => ReadyConnection | null;
  readonly updateView: (
    of: BridgeConnection,
    change: Partial<YoyoConnectionView>,
  ) => Effect.Effect<void>;
}) {
  const runFork = yield* FiberSet.makeRuntime<never>();
  const lanes: Record<YoyoModule, Lane> = {
    hub: makeLane(),
    groups: makeLane(),
    review: makeLane(),
    retry: makeLane(),
    models: makeLane(),
  };
  const observers: Array<(read: ModuleRead) => Effect.Effect<void>> = [];
  let watched: ModuleName | null = null;
  let watcher: Fiber.Fiber<void> | null = null;
  let targets: ReadonlyArray<ModuleTarget> = [];
  let targetWatchers: ReadonlyArray<Fiber.Fiber<void>> = [];
  /** The last target of each module that a write or a refresh has asked for. */
  const refreshed = new Map<YoyoModule, ModuleTarget>();
  let lastSession: {
    readonly instanceId: string;
    readonly target: ModuleTarget;
    readonly handle: string | null;
  } | null = null;

  const observe = (read: ModuleRead) =>
    Effect.forEach(observers, (observer) => observer(read), { discard: true });

  const watchedTarget = (module: YoyoModule) =>
    targets.find((target) => target.module === module) ?? null;

  const isWanted = (target: ModuleTarget) =>
    [watchedTarget(target.module), refreshed.get(target.module)].some(
      (wanted) => wanted != null && isSameTarget(wanted, target),
    );

  const request = Effect.fnUntraced(function* (bridge: BridgeConnection, asked: Asked) {
    const startedAt = yield* Clock.currentTimeMillis;
    switch (asked.module) {
      case "hub":
        return { module: asked.module, summary: yield* readHubModule(bridge), startedAt };
      case "groups":
        return { module: asked.module, summary: yield* readGroups(bridge), startedAt };
      case "retry":
        return { module: asked.module, summary: yield* readRetry(bridge, asked), startedAt };
      case "models":
        return { module: asked.module, summary: yield* readModels(bridge, asked), startedAt };
      case "review": {
        const { instanceId } = bridge;
        const isKnown =
          lastSession?.instanceId === instanceId && isSameTarget(lastSession.target, asked);
        const last = isKnown ? (lastSession?.handle ?? null) : null;
        const { summary, handle } = yield* readReview(bridge, asked, last);
        lastSession = { instanceId, target: asked, handle };
        return { module: asked.module, summary, startedAt };
      }
    }
  });

  const changeOf = (
    view: YoyoConnectionView,
    read: AnyRead,
  ): Partial<YoyoConnectionView> | null => {
    switch (read.module) {
      case "hub":
        return isSameContent(view.hub, read.summary) ? null : { hub: read.summary };
      case "groups":
        return isSameContent(view.groups, read.summary) ? null : { groups: read.summary };
      default:
        return !isWanted(read.summary.target) ||
          isSameContent(view.targets[read.module], read.summary)
          ? null
          : { targets: { ...view.targets, [read.module]: read.summary } };
    }
  };

  const readNow = Effect.fnUntraced(
    function* (asked: Asked): Effect.fn.Return<AnyRead | null> {
      const ready = connection.ready();
      if (ready === null) return null;
      const { bridge } = ready;
      const read: AnyRead | null = yield* request(bridge, asked).pipe(
        Effect.catchTags({ YoyoRequestError: () => Effect.succeed(null) }),
      );
      const current = connection.ready();
      if (read === null || current === null || current.bridge !== bridge) return null;
      const change = changeOf(current.view, read);
      if (change !== null) yield* connection.updateView(bridge, change);
      if (read.module !== "review" && read.module !== "models") yield* observe(read);
      return read;
    },
    Effect.catchDefect(() =>
      Effect.logError("A read of a Yoyo module failed unexpectedly.").pipe(Effect.as(null)),
    ),
  );

  const start = ({ asked, done }: Waiting) => {
    const lane = lanes[asked.module];
    lane.isRunning = true;
    runFork(
      readNow(asked).pipe(
        Effect.flatMap((read) =>
          Effect.sync(() => {
            lane.isRunning = false;
            const next = lane.next.shift();
            if (next !== undefined) start(next);
            Deferred.doneUnsafe(done, Effect.succeed(read));
          }),
        ),
      ),
    );
  };

  const ask = (asked: Asked) =>
    Effect.suspend(() => {
      if (connection.ready() === null) return Effect.succeed(null);
      const lane = lanes[asked.module];
      const shared = lane.next.find((waiting) => isSameAsked(waiting.asked, asked));
      if (shared !== undefined) return Deferred.await(shared.done);
      const waiting = { asked, done: Deferred.makeUnsafe<AnyRead | null>() };
      if (lane.isRunning) lane.next.push(waiting);
      else start(waiting);
      return Deferred.await(waiting.done);
    });

  /** A read that starts after this call. Null if there is no connection, or it was lost. */
  const read = Effect.fnUntraced(function* (
    asked: { readonly module: ModuleName } | Extract<ModuleTarget, { readonly module: "retry" }>,
  ) {
    const found = yield* ask(asked);
    return found === null || found.module === "review" || found.module === "models" ? null : found;
  });

  const keepReading = (asked: Asked, first: "at_once" | "later") =>
    runFork(
      Effect.gen(function* () {
        if (first === "later") yield* Effect.sleep(WATCH_EVERY);
        while (connection.ready() !== null) {
          yield* ask(asked);
          yield* Effect.sleep(WATCH_EVERY);
        }
      }),
    );

  const restart = (first: "at_once" | "later") => {
    watcher?.interruptUnsafe();
    watcher =
      watched === null || connection.ready() === null
        ? null
        : keepReading({ module: watched }, first);
  };
  const restartTargets = () => {
    for (const fiber of targetWatchers) fiber.interruptUnsafe();
    targetWatchers =
      connection.ready() === null ? [] : targets.map((target) => keepReading(target, "at_once"));
  };

  return {
    read,
    watch: (module: ModuleName | null) =>
      Effect.sync(() => {
        watched = module;
        restart("at_once");
      }),
    watchedTarget,
    /** The module that the page shows, if it belongs to a project. */
    shownModule: (): ModuleTarget["module"] | null => targets[0]?.module ?? null,
    watchTargets: (wanted: ReadonlyArray<ModuleTarget>) =>
      Effect.sync(() => {
        targets = wanted;
        for (const { module } of wanted) refreshed.delete(module);
        restartTargets();
      }),
    /** The page gets these reads too, also if it does not watch the target. */
    refreshTargets: (wanted: ReadonlyArray<ModuleTarget>) =>
      Effect.suspend(() => {
        for (const target of wanted) refreshed.set(target.module, target);
        return Effect.forEach(wanted, ask, { concurrency: "unbounded", discard: true });
      }),
    listen: (observer: (read: ModuleRead) => Effect.Effect<void>) => {
      observers.push(observer);
    },
    /** A connection became ready. Its attempt has already read the hub. */
    connected: (hubStartedAt: number) => {
      const ready = connection.ready();
      if (ready === null) return;
      restart(watched === "hub" ? "later" : "at_once");
      // A handle of an earlier instance names nothing now. The page then watches a new one.
      const known = new Set(
        ready.view.contexts.repositories.flatMap(({ checkouts }) =>
          checkouts.map(({ checkoutId }) => checkoutId),
        ),
      );
      targets = targets.filter(({ checkoutId }) => known.has(checkoutId));
      refreshed.clear();
      restartTargets();
      runFork(observe({ module: "hub", summary: ready.view.hub, startedAt: hubStartedAt }));
    },
  };
});
export type ModuleReader = Effect.Success<ReturnType<typeof makeModuleReader>>;
