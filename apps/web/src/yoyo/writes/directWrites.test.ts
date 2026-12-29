import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import {
  awaitWrite,
  holdResponse,
  openWindow,
  openWindowOn,
  worldOf,
} from "../connection/testkit/businessSession";
import { catalog, service } from "../connection/testkit/fixtures";
import {
  modelsTarget,
  retryTarget,
  reviewTarget,
  threadId,
} from "../connection/testkit/moduleFixtures";
import { envelope } from "../connection/testkit/sessionHarness";
import type { ModelsWrite, ReviewWrite, RetryWrite } from "./write";

const review = {
  module: "review",
  target: reviewTarget,
  instanceId: service.instanceId,
  threadId,
  threadScope: threadId,
  expected: "audit-1",
  change: { action: "rule.revoke", params: { category: "Review timing", scope: "project" } },
} satisfies ReviewWrite;

const modelSave = {
  module: "models",
  target: modelsTarget,
  instanceId: service.instanceId,
  expected: "models-1",
  conversation: threadId,
  threadScope: null,
  task: null,
  change: { action: "save", params: { scope: "project", roles: {} } },
} satisfies ModelsWrite;

it.effect("YW-01 simultaneous clicks and a click during the read after the write send once", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), reviewTarget);
    const { journal } = w.bridge;
    const post = yield* holdResponse();
    const read = yield* holdResponse();
    journal.controls.afterPost = (_, response) => post.reply(response);
    journal.controls.afterRead = ({ path }, response) =>
      path === "/v1/audit" && journal.effects.length > 0 ? read.reply(response) : response;
    const first = yield* w.session.writes
      .write(review)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(post.entered, first);
    expect(yield* w.session.writes.write(review)).toEqual({ status: "busy" });
    post.release();
    yield* awaitWrite(read.entered, first);
    expect(yield* w.session.writes.write(review)).toEqual({ status: "busy" });
    read.release();
    expect(yield* Fiber.join(first)).toMatchObject({ status: "done" });
    expect([journal.posts.length, journal.effects.length]).toEqual([1, 1]);
  }),
);

const networkFailure = () => new TypeError("Fixture lost the HTTP answer");

it.effect.each([false, true])(
  "YW-02 repeats the identical operation after a lost answer, arrived=%s",
  (arrived) =>
    Effect.gen(function* () {
      const w = yield* openWindowOn(worldOf(), reviewTarget);
      const { journal } = w.bridge;

      const lose = () => {
        journal.controls.beforePost = () => {};
        journal.controls.afterPost = (_, response) => response;
        return networkFailure();
      };
      if (arrived)
        journal.controls.afterPost = () => {
          throw lose();
        };
      else
        journal.controls.beforePost = () => {
          throw lose();
        };
      const reconnect = yield* answerReconnect(w, () => service.instanceId);
      expect(yield* w.session.writes.write(review)).toMatchObject({ status: "done" });
      expect(journal.posts).toEqual([journal.posts[0], journal.posts[0]]);
      expect(journal.effects).toEqual([journal.posts[0]]);
      yield* Fiber.interrupt(reconnect);
    }),
);

const answerReconnect = Effect.fn("DirectWritesTest.answerReconnect")(function* (
  w: Effect.Success<ReturnType<typeof openWindow>>,
  instance: () => string,
) {
  const { protocol, socket } = w.paired;
  return yield* Effect.gen(function* () {
    const attempt = yield* protocol.connect;
    const nextService = { ...service, instanceId: instance() };
    w.test.setService(nextService);
    yield* socket.send(yield* protocol.credential(attempt.requestNonce, { service: nextService }));
  }).pipe(Effect.forkScoped({ startImmediately: true }));
});

it.effect.each(["done", "no_record", "unknown"] as const)(
  "YW-03 a new instance looks up a lost operation and yields %s",
  (status) =>
    Effect.gen(function* () {
      const w = yield* openWindowOn(worldOf(), reviewTarget);
      const { journal } = w.bridge;
      const switchBridge = () => {
        w.bridge.state.instanceId = "bridge-second";
        throw networkFailure();
      };
      if (status === "no_record") journal.controls.beforePost = switchBridge;
      else journal.controls.afterPost = switchBridge;
      journal.controls.unreadableOperation = status === "unknown";
      const reconnect = yield* answerReconnect(w, () => w.bridge.state.instanceId);
      expect(yield* w.session.writes.write(review)).toMatchObject({ status });
      const operationId = journal.posts[0]?.operationId;
      const lookup = journal.reads.findIndex(
        ({ path }) => path === `/v1/operations/${operationId}`,
      );
      expect(lookup).toBeGreaterThanOrEqual(0);
      if (status === "no_record")
        expect(journal.reads.slice(lookup + 1).some(({ path }) => path === "/v1/audit")).toBe(true);
      if (status === "unknown")
        expect(yield* w.session.writes.write(review)).toEqual({ status: "busy" });
      expect(journal.posts).toHaveLength(1);
      expect(journal.effects).toHaveLength(status === "no_record" ? 0 : 1);
      yield* Fiber.interrupt(reconnect);
    }),
);

it.effect(
  "YW-03 a pending operation stops waiting at five minutes and keeps its module locked",
  () =>
    Effect.gen(function* () {
      const w = yield* openWindowOn(worldOf(), reviewTarget);
      const { journal } = w.bridge;
      journal.controls.pending = true;
      const entered = yield* Deferred.make<void>();
      journal.controls.afterPost = (_, response) => {
        Deferred.doneUnsafe(entered, Effect.void);
        return response;
      };
      const first = yield* w.session.writes
        .write(review)
        .pipe(Effect.forkScoped({ startImmediately: true }));
      yield* awaitWrite(entered, first);
      yield* TestClock.adjust("5 minutes");
      expect(yield* Fiber.join(first)).toEqual({ status: "unknown" });
      expect(yield* w.session.writes.write(review)).toEqual({ status: "busy" });
      const [post] = journal.posts;
      expect(journal.posts).toHaveLength(1);
      expect(
        journal.reads
          .filter(({ path }) => path.startsWith("/v1/operations/"))
          .map(({ path }) => path),
      ).toEqual(expect.arrayContaining([`/v1/operations/${post?.operationId}`]));
      expect(
        new Set(
          journal.reads
            .filter(({ path }) => path.startsWith("/v1/operations/"))
            .map(({ path }) => path),
        ).size,
      ).toBe(1);
      expect(journal.effects).toHaveLength(0);
    }),
);

it.effect("YW-04 a revision refusal rereads and the next click uses a fresh operation", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), reviewTarget);
    const { journal } = w.bridge;
    journal.controls.beforePost = () => {
      journal.revisions.audit = "audit-changed";
    };
    expect(yield* w.session.writes.write(review)).toEqual({ status: "changed" });
    expect(journal.posts).toHaveLength(1);
    const state = yield* SubscriptionRef.get(w.session.state);
    expect(state.status === "ready" && state.view.targets.review?.revision).toBe("audit-changed");
    expect(journal.reads.some(({ path }) => path === "/v1/audit")).toBe(true);
    expect(yield* w.session.writes.write({ ...review, expected: "audit-changed" })).toMatchObject({
      status: "done",
    });
    expect(journal.posts.map(({ expected }) => expected)).toEqual(["audit-1", "audit-changed"]);
    expect(new Set(journal.posts.map(({ operationId }) => operationId)).size).toBe(2);
    expect(journal.effects).toEqual([journal.posts[1]]);
  }),
);

it.effect("YW-05 an obsolete read, click and instance cannot write the wrong target", () =>
  Effect.gen(function* () {
    const w = yield* openWindow(worldOf());
    const { journal } = w.bridge;
    yield* w.session.watchTargets([reviewTarget]);
    yield* w.session.refreshTargets([reviewTarget]);
    const before = yield* SubscriptionRef.get(w.session.state);
    expect(before.status === "ready" && before.view.targets.review?.target).toEqual(reviewTarget);
    const older = yield* holdResponse();
    journal.controls.afterRead = ({ url }, response) =>
      new URL(url).searchParams.get("threadId") === threadId ? older.reply(response) : response;
    const initial = yield* w.session
      .refreshTargets([reviewTarget])
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(older.entered, initial);
    const target = { ...reviewTarget, threadId: "thread-old" };
    const nextRead = yield* w.session
      .watchTargets([target])
      .pipe(Effect.forkScoped({ startImmediately: true }));
    older.release();
    yield* Fiber.join(initial);
    yield* Fiber.join(nextRead);
    yield* w.session.refreshTargets([target]);
    expect(
      w.test.snapshots
        .slice(
          w.test.snapshots.findIndex(
            (snapshot) =>
              snapshot.status === "ready" &&
              snapshot.view.targets.review?.target.threadId === target.threadId,
          ),
        )
        .some(
          (snapshot) =>
            snapshot.status === "ready" &&
            snapshot.view.targets.review?.target.threadId === threadId,
        ),
    ).toBe(false);
    const state = yield* SubscriptionRef.get(w.session.state);
    expect(state.status === "ready" && state.view.targets.review?.target).toEqual(target);
    expect(yield* w.session.writes.write(review)).toEqual({ status: "reload" });
    const current = { ...review, target, threadId: target.threadId, threadScope: target.threadId };
    expect(yield* w.session.writes.write({ ...current, instanceId: "older-instance" })).toEqual({
      status: "reload",
    });
    expect(yield* w.session.writes.write(current)).toMatchObject({ status: "done" });
    expect(journal.posts).toMatchObject([
      { target: { checkoutId: target.checkoutId, threadId: target.threadId } },
    ]);
    expect(journal.effects).toEqual(journal.posts);
  }),
);

it.effect.each(["missing", "expired"] as const)(
  "YW-06 %s catalog keeps model changes off",
  (status) =>
    Effect.gen(function* () {
      const w = yield* openWindowOn(worldOf(), modelsTarget);
      const { journal } = w.bridge;
      const start = w.test.calls.length;
      if (status === "missing") w.test.setFacts(Effect.succeed({ catalog: null, runs: [] }));
      else journal.controls.facts = () => null;
      expect(yield* w.session.writes.write(modelSave)).toEqual({ status: "facts" });
      if (status === "expired") {
        expect(w.test.calls.slice(start)).toContainEqual(
          expect.objectContaining({ method: "POST", path: "/v1/contexts" }),
        );
      }
      expect(
        yield* w.session.writes.write({
          ...modelSave,
          change: { action: "preset.delete", params: { name: "Old preset" } },
        }),
      ).toMatchObject({ status: "done" });
      expect(journal.posts.map(({ action }) => action)).toEqual(["preset.delete"]);
      expect(journal.effects).toEqual(journal.posts);
    }),
);

it.effect("YW-06 reads what the page shows again once the bridge has its facts", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), retryTarget);
    const start = w.test.calls.length;
    const { checkoutId, threadId } = retryTarget;
    expect(yield* w.session.publishFacts({ checkoutId, threadId })).toBe("published");
    expect(w.test.calls.slice(start).map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /v1/contexts",
      expect.stringMatching(/^GET \/v1\/retry/),
    ]);
  }),
);

it.effect("YW-06 runs alone save a moment and a slow pending write keeps the connection", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), retryTarget);
    const { journal } = w.bridge;
    const run = journal.data.retry.runs.at(-1)!;
    w.test.setFacts(
      Effect.succeed({
        catalog: null,
        runs: [
          {
            runId: run.runId,
            ordinal: run.ordinal,
            status: "completed",
            providerInstanceId: run.provider ?? "codex",
            model: run.model ?? "gpt-5.4",
          },
        ],
      }),
    );
    const request = {
      module: "retry",
      target: retryTarget,
      instanceId: service.instanceId,
      change: {
        action: "snapshot.create",
        params: { anchor: { type: "run", runId: run.runId }, label: "Before retry" },
        seen: journal.data.retry,
      },
    } satisfies RetryWrite;
    const post = yield* holdResponse();
    const repeated = yield* Deferred.make<void>();
    journal.controls.pending = true;
    journal.controls.afterPost = (_, response) => {
      if (journal.posts.length === 2) Deferred.doneUnsafe(repeated, Effect.void);
      return post.reply(response);
    };
    const start = w.test.calls.length;
    const first = yield* w.session.writes
      .write(request)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* awaitWrite(post.entered, first);
    const facts = w.test.calls
      .slice(start)
      .find(({ method, path }) => method === "POST" && path === "/v1/contexts");
    expect(JSON.parse(String(facts?.init.body))).toMatchObject({ runs: [{ runId: run.runId }] });
    expect(JSON.parse(String(facts?.init.body))).not.toHaveProperty("catalog");
    yield* TestClock.adjust("120 seconds");
    expect((yield* SubscriptionRef.get(w.session.state)).status).toBe("ready");
    yield* awaitWrite(repeated, first);
    post.release();
    yield* TestClock.adjust("1 second");
    const id = journal.posts[0]!.operationId;
    journal.finish(id);
    yield* TestClock.adjust("6 seconds");
    expect(yield* Fiber.join(first)).toMatchObject({ status: "done" });
    expect(journal.reads.some(({ path }) => path === `/v1/operations/${id}`)).toBe(true);
    expect(journal.effects).toEqual([journal.posts[0]]);
  }),
);

it.effect("YW-06 runs that T3 has not loaded yet are not posted as an empty conversation", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), retryTarget);
    w.test.setFacts(Effect.succeed({ catalog, runs: null }));
    const start = w.test.calls.length;
    const { checkoutId, threadId } = retryTarget;
    expect(yield* w.session.publishFacts({ checkoutId, threadId })).toBe("catalog_only");
    const post = w.test.calls.slice(start).find(({ method }) => method === "POST");
    const body = JSON.parse(String(post?.init.body));
    expect(body).toMatchObject({ catalog });
    expect(body).not.toHaveProperty("runs");
  }),
);

it.effect("YW-06 a conversation without rounds is told apart from one that is not loaded", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), retryTarget);
    const { checkoutId, threadId } = retryTarget;
    const start = w.test.calls.length;
    w.test.setFacts(Effect.succeed({ catalog: null, runs: [] }));
    expect(yield* w.session.publishFacts({ checkoutId, threadId })).toBe("nothing");
    w.test.setFacts(Effect.succeed({ catalog: null, runs: null }));
    expect(yield* w.session.publishFacts({ checkoutId, threadId })).toBe("unavailable");
    expect(w.test.calls).toHaveLength(start);
  }),
);

it.effect("YW-02 a repeat that finds no room looks up the first request", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), reviewTarget);
    const { journal } = w.bridge;
    journal.controls.afterPost = () => {
      journal.controls.afterPost = () =>
        envelope(
          service.instanceId,
          null,
          { status: "error", error: { code: "capacity", message: "Fixture is full" } },
          503,
        );
      throw networkFailure();
    };
    const reconnect = yield* answerReconnect(w, () => service.instanceId);
    expect(yield* w.session.writes.write(review)).toMatchObject({ status: "done" });
    const id = journal.posts[0]?.operationId;
    expect(journal.reads.some(({ path }) => path === `/v1/operations/${id}`)).toBe(true);
    expect(journal.effects).toHaveLength(1);
    yield* Fiber.interrupt(reconnect);
  }),
);

it.effect("YX-02 the pages of one read name each combination once", () =>
  Effect.gen(function* () {
    const w = yield* openWindowOn(worldOf(), retryTarget);
    const { journal } = w.bridge;
    const { retry } = journal.data;
    const combos = [{ name: "Two models", routes: [] }];
    journal.controls.afterRead = ({ url }, response) => {
      const isSecond = new URL(url).searchParams.has("cursor");
      const page = isSecond
        ? { ...retry, combos, runs: [], snapshots: [], sessions: [] }
        : { ...retry, combos };
      return new URL(url).pathname === "/v1/retry"
        ? envelope(service.instanceId, page, {
            revision: journal.revisions.retry,
            nextCursor: isSecond ? null : "second",
          })
        : response;
    };
    yield* w.session.refreshTargets([retryTarget]);
    const state = yield* SubscriptionRef.get(w.session.state);
    const read = state.status === "ready" ? state.view.targets.retry : null;
    expect(read?.data?.combos).toEqual(combos);
    expect(read?.data?.runs).toHaveLength(retry.runs.length);
  }),
);
