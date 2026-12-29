import { it } from "@effect/vitest";
import { openCredentials, signPayload } from "@t3tools/yoyo-link/pairing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import { openRenderer, rendererKeys } from "../testkit/renderer.ts";
import { approve, begin, sessionScenario, sessionScenarioWith } from "../testkit/scenario.ts";

it.effect("YC-01 the approval code matches and the renderer can decrypt credentials", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer, dialog } = yield* approve(env);
    expect(dialog.code).toBe(renderer.code);
    const request = yield* renderer.connect(renderer.sid, 1);
    const credentials = yield* renderer.credentials;
    expect(credentials).toMatchObject({
      sid: renderer.sid,
      audience: renderer.keys.sign.thumbprint,
      requestNonce: request.requestNonce,
      bearer: env.bridge.bearer,
      port: env.bridge.service().port,
    });
    expect(env.bridge.matches(credentials.lease)).toBe(true);
  }),
);

it.effect.each(["declined", "timed_out"] as const)(
  "YC-02 a %s dialog refuses and does not ask again automatically",
  (reason) =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const renderer = yield* begin(env.endpoint);
      yield* renderer.expectMessage("approval");
      (yield* env.approvals.next).answer(reason);
      expect(yield* renderer.expectMessage("refused")).toEqual({ type: "refused", reason });
      expect(yield* renderer.next).toBeNull();
      yield* TestClock.adjust(120_000);
      const resume = yield* begin(env.endpoint, renderer.keys, true);
      expect(yield* resume.expectMessage("refused")).toMatchObject({ reason: "not_paired" });
      expect(env.approvals.dialogs).toHaveLength(1);
      expect(env.bridge.calls).toEqual([]);
    }),
);

it.effect("YC-02 closing a waiting socket dismisses it and ignores its late answer", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const renderer = yield* begin(env.endpoint);
    yield* renderer.expectMessage("approval");
    const dialog = yield* env.approvals.next;
    yield* renderer.close;
    yield* Effect.promise(() => dialog.interrupted);
    dialog.answer("allowed");
    const resume = yield* begin(env.endpoint, renderer.keys, true);
    expect(yield* resume.expectMessage("refused")).toMatchObject({ reason: "not_paired" });
    expect(env.approvals.dialogs).toHaveLength(1);
    expect(env.bridge.calls).toEqual([]);
  }),
);

it.effect.each(["signer", "purpose"] as const)(
  "YC-03 rejects a proof with the wrong %s",
  (invalid) =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const keys = yield* rendererKeys;
      const renderer = yield* openRenderer(env.endpoint, keys);
      const { proof } = yield* renderer.prove();
      const other = yield* rendererKeys;
      const token =
        invalid === "signer"
          ? yield* signPayload("proof", other.sign, proof)
          : yield* signPayload("tick", keys.sign, {
              sid: proof.sid,
              nonce: proof.nonce,
              counter: 1,
            });
      yield* renderer.send({ type: "prove", proof: token });
      expect(yield* renderer.next).toBeNull();
      expect(env.approvals.dialogs).toEqual([]);
      expect(env.bridge.calls).toEqual([]);
    }),
);

it.effect(
  "YC-04 ignores replayed connect and old or repeated alive but validates an old signature",
  () =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const { renderer } = yield* approve(env);
      const first = yield* renderer.connect(renderer.sid, 1);
      yield* renderer.credentials;
      yield* renderer.send(first.message);
      yield* TestClock.adjust(15_000);
      const firstTick = yield* renderer.tick;
      yield* TestClock.adjust(15_000);
      const secondTick = yield* renderer.tick;
      yield* renderer.alive(firstTick);
      const secondAlive = yield* renderer.alive(secondTick);
      yield* env.bridge.next("lease.renew");
      yield* renderer.send(secondAlive);
      const second = yield* renderer.connect(renderer.sid, 2);
      expect(yield* renderer.credentials).toMatchObject({ requestNonce: second.requestNonce });
      expect(env.bridge.calls.filter(({ op }) => op === "lease.issue")).toHaveLength(2);
      expect(env.bridge.calls.filter(({ op }) => op === "lease.renew")).toHaveLength(1);
      const foreign = yield* rendererKeys;
      yield* renderer.send({
        type: "alive",
        answer: yield* signPayload("alive", foreign.sign, firstTick),
      });
      expect(yield* renderer.next).toBeNull();
      const resume = yield* begin(env.endpoint, renderer.keys, true);
      expect(yield* resume.expectMessage("refused")).toMatchObject({ reason: "not_paired" });
    }),
);

it.effect("YC-05 the second renderer waits for its own approval and credentials", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const first = yield* begin(env.endpoint);
    expect(yield* first.expectMessage("approval")).toMatchObject({ state: "waiting" });
    const firstDialog = yield* env.approvals.next;
    const second = yield* begin(env.endpoint);
    expect(yield* second.expectMessage("approval")).toMatchObject({ state: "queued" });
    expect(env.approvals.dialogs).toHaveLength(1);
    firstDialog.answer("allowed");
    yield* first.expectMessage("paired");
    expect(yield* second.expectMessage("approval")).toMatchObject({ state: "waiting" });
    const secondDialog = yield* env.approvals.next;
    yield* first.connect(first.sid, 1);
    const firstMessage = yield* first.expectMessage("credentials");
    expect(
      yield* Effect.flip(
        openCredentials({
          token: firstMessage.token,
          recipient: second.keys.encrypt,
          signer: env.endpoint.publicKey,
        }),
      ),
    ).toMatchObject({ operation: "open" });
    secondDialog.answer("allowed");
    yield* second.expectMessage("paired");
    yield* second.connect(second.sid, 1);
    expect(yield* second.credentials).toMatchObject({ audience: second.keys.sign.thumbprint });
  }),
);

it.effect(
  "YC-06 silence expires a lease and a timely answer keeps a new one past connect expiry",
  () =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const { renderer } = yield* approve(env);
      yield* renderer.connect(renderer.sid, 1);
      const silent = yield* renderer.credentials;
      for (let index = 0; index < 3; index++) {
        yield* TestClock.adjust(15_000);
        yield* renderer.tick;
      }
      expect(env.bridge.matches(silent.lease)).toBe(false);
      expect(env.bridge.calls.filter(({ op }) => op === "lease.renew")).toEqual([]);
      yield* renderer.connect(renderer.sid, 2);
      const active = yield* renderer.credentials;
      for (let index = 0; index < 8; index++) {
        yield* TestClock.adjust(15_000);
        yield* renderer.alive(yield* renderer.tick);
        expect(yield* env.bridge.next("lease.renew")).toMatchObject({ lease: active.lease });
        yield* env.bridge.replied("lease.renew");
        expect(env.bridge.matches(active.lease)).toBe(true);
      }
      expect(env.approvals.dialogs).toHaveLength(1);
    }),
);

it.effect("YC-06 an alive answer that grows stale behind a held renewal cannot renew", () =>
  Effect.gen(function* () {
    const held = Promise.withResolvers<void>();
    const env = yield* sessionScenarioWith({
      renewalsWaitFor: Effect.promise(() => held.promise),
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => held.resolve()));
    const { renderer } = yield* approve(env);
    yield* renderer.connect(renderer.sid, 1);
    yield* renderer.credentials;
    yield* TestClock.adjust(15_000);
    yield* renderer.alive(yield* renderer.tick);
    yield* env.bridge.next("lease.renew");
    yield* env.bridge.replied("lease.renew");
    yield* TestClock.adjust(15_000);
    yield* renderer.alive(yield* renderer.tick);
    yield* renderer.settled;
    yield* TestClock.adjust(31_000);
    const staleTurn = env.nextFrontendRead();
    held.resolve();
    yield* staleTurn;
    yield* renderer.settled;
    expect(env.renewals()).toBe(1);
    yield* renderer.connect(renderer.sid, 2);
    let next = yield* renderer.next;
    while (next?.type === "tick") next = yield* renderer.next;
    expect(next?.type).toBe("credentials");
    expect(env.approvals.dialogs).toHaveLength(1);
  }),
);

it.effect("YC-06 a frontend change before renewal ends the pairing without renewing", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* renderer.connect(renderer.sid, 1);
    yield* renderer.credentials;
    yield* TestClock.adjust(15_000);
    const tick = yield* renderer.tick;
    yield* env.home.select(env.home.home);
    yield* renderer.alive(tick);
    expect(yield* renderer.expectMessage("lease_ended")).toMatchObject({
      reason: "frontend_changed",
    });
    expect(yield* renderer.next).toBeNull();
    expect(env.bridge.calls.filter(({ op }) => op === "lease.renew")).toEqual([]);
  }),
);

it.effect.each(["socket", "companion"] as const)(
  "YC-07 closing the %s revokes its lease",
  (ending) =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const { renderer } = yield* approve(env);
      yield* renderer.connect(renderer.sid, 1);
      const { lease } = yield* renderer.credentials;
      yield* ending === "socket" ? renderer.close : env.stop;
      expect(yield* env.bridge.next("lease.revoke")).toMatchObject({ lease });
      yield* env.bridge.replied("lease.revoke");
      expect(env.bridge.matches(lease)).toBe(false);
    }),
);

it.effect(
  "YC-08 a known renderer resumes after loss and another approval, and release forgets it",
  () =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const { renderer } = yield* approve(env);
      const second = yield* approve(env);
      expect(second.renderer.keys.sign.thumbprint).not.toBe(renderer.keys.sign.thumbprint);
      yield* renderer.close;
      const resumed = yield* begin(env.endpoint, renderer.keys, true);
      expect(yield* resumed.expectMessage("paired")).toMatchObject({
        consumerId: renderer.keys.sign.thumbprint,
      });
      const replacement = yield* begin(env.endpoint, renderer.keys, true);
      yield* replacement.expectMessage("paired");
      yield* resumed.closed;
      yield* Effect.exit(resumed.send({ type: "release" }));
      yield* replacement.connect(replacement.sid, 1);
      yield* replacement.credentials;
      expect(env.approvals.dialogs).toHaveLength(2);
      yield* replacement.send({ type: "release" });
      yield* replacement.closed;
      const released = yield* begin(env.endpoint, renderer.keys, true);
      expect(yield* released.expectMessage("refused")).toMatchObject({ reason: "not_paired" });
    }),
);

it.effect("YC-09 bridge restart delivers a new instance and port without a dialog", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* renderer.connect(renderer.sid, 1);
    const old = yield* renderer.credentials;
    yield* env.bridge.restart;
    yield* TestClock.adjust(15_000);
    yield* renderer.alive(yield* renderer.tick);
    expect(yield* renderer.expectMessage("lease_ended")).toMatchObject({
      reason: "renewal_failed",
    });
    yield* renderer.connect(renderer.sid, 2);
    const current = yield* renderer.credentials;
    expect(current.port).toBe(env.bridge.service().port);
    expect(current.port).not.toBe(old.port);
    expect(current.service.instanceId).not.toBe(old.service.instanceId);
    expect(env.approvals.dialogs).toHaveLength(1);
  }),
);

it.effect.each([
  ["Origin", { origin: "https://example.test" }],
  ["Host", { host: "localhost" }],
  ["path", { path: "/elsewhere" }],
] as const)("YC-11 wrong %s receives 404 and cannot upgrade", ([, options]) =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const renderer = yield* openRenderer(env.endpoint, yield* rendererKeys, options);
    expect(renderer.status).toBe(404);
  }),
);

it.effect.each(["lease.issue", "lease.renew"] as const)(
  "YC-15 a socket replaced during %s revokes old access before issuing new access",
  (pending) =>
    Effect.gen(function* () {
      const env = yield* sessionScenario;
      const { renderer } = yield* approve(env);
      const unblock = env.bridge.hold(pending);
      yield* renderer.connect(renderer.sid, 1);
      if (pending === "lease.renew") {
        yield* renderer.credentials;
        yield* TestClock.adjust(15_000);
        yield* renderer.alive(yield* renderer.tick);
      }
      yield* env.bridge.next(pending);
      yield* renderer.close;
      const resumed = yield* begin(env.endpoint, renderer.keys, true);
      unblock();
      yield* resumed.expectMessage("paired");
      yield* resumed.connect(resumed.sid, 1);
      const current = yield* resumed.credentials;
      const revoked = yield* env.bridge.next("lease.revoke");
      expect(revoked.lease).not.toBe(current.lease);
      expect(env.bridge.matches(String(revoked.lease))).toBe(false);
      expect(env.bridge.matches(current.lease)).toBe(true);
      const order = env.bridge.calls.map(({ op }) => op);
      expect(order.indexOf("lease.revoke")).toBeLessThan(order.lastIndexOf("lease.issue"));
    }),
);

it.effect("YC-15 a newer connect supersedes a held issue and receives the only credentials", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    const unblock = env.bridge.hold("lease.issue");
    yield* renderer.connect(renderer.sid, 1);
    yield* env.bridge.next("lease.issue");
    const second = yield* renderer.connect(renderer.sid, 2);
    yield* TestClock.adjust(1);
    unblock();
    expect(yield* renderer.credentials).toMatchObject({ requestNonce: second.requestNonce });
    const revoked = yield* env.bridge.next("lease.revoke");
    expect(env.bridge.matches(String(revoked.lease))).toBe(false);
  }),
);

it.effect("YC-15 closing during approval allows the waiting replacement to ask", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const renderer = yield* begin(env.endpoint);
    yield* renderer.expectMessage("approval");
    const first = yield* env.approvals.next;
    const replacement = yield* begin(env.endpoint, renderer.keys);
    expect(yield* replacement.expectMessage("approval")).toMatchObject({ state: "queued" });
    yield* renderer.close;
    yield* Effect.promise(() => first.interrupted);
    first.answer("allowed");
    expect(yield* replacement.expectMessage("approval")).toMatchObject({ state: "waiting" });
    (yield* env.approvals.next).answer("allowed");
    yield* replacement.expectMessage("paired");
    yield* replacement.connect(replacement.sid, 1);
    yield* replacement.credentials;
  }),
);

it.effect("YC-15 a connect expiring during start never issues or delivers a lease", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    const releaseStart = yield* env.starter.hold;
    yield* renderer.connect(renderer.sid, 1, 1_000);
    yield* env.starter.next;
    yield* TestClock.adjust(1_001);
    yield* releaseStart;
    expect(yield* renderer.expectMessage("unavailable")).toMatchObject({
      reason: "expired",
      counter: 1,
    });
    const fresh = yield* renderer.connect(renderer.sid, 2);
    expect(yield* renderer.credentials).toMatchObject({ requestNonce: fresh.requestNonce });
    expect(env.bridge.calls.filter(({ op }) => op === "lease.issue")).toHaveLength(1);
  }),
);

const threadsOf = (checkout: string) => ({
  threads: [{ threadId: "thread", projectId: "project", checkout }],
});
const threadIn = (checkout: string) => ({ projects: [], ...threadsOf(checkout) });

it.effect("YC-15 contexts of a replaced socket reach the bridge before those of the new one", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* renderer.send({ type: "contexts", contexts: threadIn("/old") });
    const unblock = env.bridge.hold("context.register");
    yield* renderer.connect(renderer.sid, 1);
    yield* env.bridge.next("context.register");
    yield* renderer.close;
    const resumed = yield* begin(env.endpoint, renderer.keys, true);
    yield* resumed.expectMessage("paired");
    yield* resumed.send({ type: "contexts", contexts: threadIn("/new") });
    yield* resumed.connect(resumed.sid, 1);
    yield* env.starter.next;
    yield* env.starter.next;
    // A round trip of its own gives a registration that does not wait the time to arrive.
    yield* begin(env.endpoint);
    unblock();
    expect(yield* env.bridge.replied("context.register")).toMatchObject(threadsOf("/old"));
    expect(yield* env.bridge.replied("context.register")).toMatchObject(threadsOf("/new"));
    yield* resumed.credentials;
  }),
);

it.effect("YC-15 a superseded connect gives up its waiting registration", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    const unblock = env.bridge.hold("context.register");
    yield* renderer.connect(renderer.sid, 1);
    yield* env.starter.next;
    yield* env.bridge.next("context.register");
    for (const counter of [2, 3]) {
      yield* renderer.connect(renderer.sid, counter);
      yield* env.starter.next;
      // A round trip of its own gives the registration the time to join the line.
      yield* begin(env.endpoint);
    }
    unblock();
    yield* renderer.credentials;
    expect(env.bridge.calls.filter(({ op }) => op === "context.register")).toHaveLength(2);
  }),
);

it.effect("YC-15 contexts that the bridge refused are sent again with the next renewal", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* renderer.connect(renderer.sid, 1);
    yield* renderer.credentials;
    yield* env.bridge.next("context.register");
    env.bridge.refuseOnce("context.register");
    yield* renderer.send({ type: "contexts", contexts: threadIn("/moved") });
    expect(yield* env.bridge.next("context.register")).toMatchObject(threadsOf("/moved"));
    yield* TestClock.adjust(15_000);
    const tick = yield* renderer.tick;
    expect(renderer.received.some(({ type }) => type === "registered")).toBe(false);
    yield* renderer.alive(tick);
    expect(yield* env.bridge.next("context.register")).toMatchObject(threadsOf("/moved"));
    expect(yield* renderer.confirmation).toEqual({
      type: "registered",
      count: 1,
      missing: [],
      places: [],
    });
  }),
);

it.effect("YC-15 contexts are confirmed after the bridge's reply and before the credentials", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* renderer.send({ type: "contexts", contexts: threadIn("/gone") });
    const unblock = env.bridge.hold("context.register");
    const skipped = [{ projectId: "project", threadId: "thread", reason: "unreadable" }];
    env.bridge.answerRegistration({ ok: true, repositories: [], skipped });
    yield* renderer.connect(renderer.sid, 1);
    yield* env.bridge.next("context.register");
    // It fails if another message comes first.
    const confirmation = yield* Effect.forkScoped(renderer.confirmation, {
      startImmediately: true,
    });
    yield* renderer.settled;
    expect(confirmation.pollUnsafe()).toBeUndefined();
    unblock();
    expect(yield* Fiber.join(confirmation)).toEqual({
      type: "registered",
      count: 1,
      missing: ["thread"],
      places: [],
    });
    yield* renderer.credentials;
  }),
);

it.effect("YC-15 contexts that arrive during a registration are confirmed only by their own", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* renderer.connect(renderer.sid, 1);
    yield* renderer.credentials;
    yield* env.bridge.next("context.register");
    const unblockFirst = env.bridge.hold("context.register");
    yield* renderer.send({ type: "contexts", contexts: threadIn("/first") });
    expect(yield* env.bridge.next("context.register")).toMatchObject(threadsOf("/first"));
    const unblockSecond = env.bridge.hold("context.register");
    yield* renderer.send({ type: "contexts", contexts: threadIn("/second") });
    yield* renderer.settled;
    unblockFirst();
    expect(yield* renderer.confirmation).toMatchObject({ count: 1 });
    expect(yield* env.bridge.next("context.register")).toMatchObject(threadsOf("/second"));
    const second = yield* Effect.forkScoped(renderer.confirmation, { startImmediately: true });
    yield* renderer.settled;
    expect(second.pollUnsafe()).toBeUndefined();
    unblockSecond();
    expect(yield* Fiber.join(second)).toMatchObject({ count: 2 });
  }),
);
