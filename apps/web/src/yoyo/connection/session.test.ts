import { expect, it, vi } from "@effect/vitest";
import { generateSigningKey, randomNonce, signPayload } from "@t3tools/yoyo-link/pairing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { fakeBusinessBridge } from "./testkit/businessBridge";
import { bridgeContexts, catalog, contexts, service } from "./testkit/fixtures";
import { assertPrivateRun } from "./testkit/privacy";
import {
  envelope,
  handshake,
  harness,
  pair,
  ready,
  refusal,
  start,
} from "./testkit/sessionHarness";

it.effect("YR-01 connects in order and sends one hello for each tick", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol } = yield* ready(test);
    expect(test.snapshots).toContainEqual(
      expect.objectContaining({
        status: "ready",
        view: expect.objectContaining({ facts: "pending" }),
      }),
    );
    expect(JSON.parse(String(test.calls[3]?.init.body))).toEqual({
      version: 1,
      instanceId: service.instanceId,
      checkoutId: "bridge-first-checkout",
      threadId: "thread-recent",
      catalog,
      runs: [],
    });
    expect(JSON.parse(String(test.calls[0]?.init.body))).toEqual({
      version: 1,
      instanceId: service.instanceId,
      consumerId: expect.stringMatching(/^[\w-]{43}$/u),
    });
    for (const { url, method, path, init } of test.calls) {
      expect(url).toBe(`http://127.0.0.1:${service.port}${path}`);
      expect(init).toMatchObject({
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: expect.any(AbortSignal),
      });
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe("Bearer fixture-bearer-first");
      expect(headers.get("x-yoyo-lease")).toBe("fixture-lease-first");
      if (method === "POST") expect(headers.get("content-type")).toBe("application/json");
    }

    const hello = Promise.withResolvers<Response>();
    test.respond(({ path }) => (path === "/v1/consumer" ? hello.promise : undefined));
    const first = yield* protocol.tick(1);
    expect(yield* protocol.alive).toEqual(first);
    yield* test.request("POST", "/v1/consumer");
    const second = yield* protocol.tick(2);
    expect(yield* protocol.alive).toEqual(second);
    expect(test.calls).toHaveLength(5);
    hello.resolve(
      envelope(service.instanceId, {
        helloExpiresInSeconds: 45,
        capability: { mode: "embedded", reason: "connected", contractVersion: 1 },
      }),
    );
    yield* Effect.yieldNow;
    test.respond(() => undefined);
    const third = yield* protocol.tick(3);
    expect(yield* protocol.alive).toEqual(third);
    yield* test.request("POST", "/v1/consumer");
    expect(test.calls).toHaveLength(6);
    expect(socket.sent.filter(({ type }) => type === "alive")).toHaveLength(3);
  }),
);
const dropCodes = [
  "unauthorized",
  "lease_required",
  "lease_revoked",
  "instance_changed",
  "draining",
] as const;
it.effect.each([...dropCodes, "network", "lease_ended", "socket_closed"] as const)(
  "YR-02 clears the old lease and bearer on %s",
  (cause) =>
    Effect.gen(function* () {
      const test = yield* harness();
      const { socket, protocol } = yield* ready(test);
      if (cause === "lease_ended") {
        yield* socket.send({ type: "lease_ended", reason: "renewal_failed" });
      } else if (cause === "socket_closed") {
        yield* socket.close;
      } else {
        test.respond(() => {
          if (cause === "network") return Promise.reject(new TypeError("Fixture network failure"));
          return refusal(service.instanceId, cause);
        });
        yield* test.session
          .operation("old-operation")
          .pipe(Effect.ignore, Effect.forkScoped({ startImmediately: true }));
        yield* test.request("GET", "/v1/operations/old-operation");
      }
      const nextSocket = cause === "socket_closed" ? yield* test.socket : socket;
      const next =
        cause === "socket_closed" ? yield* handshake(nextSocket, test.signer, true) : protocol;
      if (cause === "socket_closed") yield* next.paired;
      const attempt = yield* next.connect;
      const count = test.calls.length;
      yield* test.session.operation("while-reconnecting").pipe(Effect.flip);
      expect(test.calls).toHaveLength(count);
      test.respond(() => undefined);
      yield* nextSocket.send(
        yield* next.credential(attempt.requestNonce, {
          bearer: "fixture-bearer-next",
          lease: "fixture-lease-next",
        }),
      );
      const hello = yield* test.request("POST", "/v1/consumer");
      expect(new Headers(hello.init.headers).get("authorization")).toBe(
        "Bearer fixture-bearer-next",
      );
      expect(new Headers(hello.init.headers).get("x-yoyo-lease")).toBe("fixture-lease-next");
    }),
);

it.effect("YR-03 reconnects immediately, then only retries an open page every 30 seconds", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket } = yield* ready(test);
    yield* test.session.setPageOpen(false);
    test.failOpening(true);
    yield* socket.close;
    yield* test.state((state) => state.status === "offline");
    expect(test.snapshots.some((state) => state.status === "reconnecting")).toBe(true);
    expect([yield* test.attempt, yield* test.attempt]).toEqual([1, 2]);
    yield* TestClock.adjust(60_000);
    expect(test.attempts()).toBe(2);

    yield* test.session.setPageOpen(true);
    expect(yield* test.attempt).toBe(3);
    yield* TestClock.adjust(29_999);
    expect(test.attempts()).toBe(3);
    yield* TestClock.adjust(1);
    expect(yield* test.attempt).toBe(4);
    yield* TestClock.adjust(30_000);
    expect(yield* test.attempt).toBe(5);
    yield* test.session.setPageOpen(false);
    test.failOpening(false);
    yield* test.session.reconnect;
    const retry = yield* test.socket;
    expect((yield* retry.next("open")).resumeOnly).toBe(true);
    expect(test.attempts()).toBe(6);
  }),
);

it.effect("YR-04 reads fresh handles after a response from a new instance", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol } = yield* ready(test);
    const nextService = { ...service, instanceId: "bridge-next", port: 42112 };
    test.respond(({ path }) =>
      path === "/v1/hub"
        ? envelope(nextService.instanceId, {
            registration: { status: "active", threadId: "wrong-generation", link: null },
          })
        : undefined,
    );
    yield* test.session.refreshHub.pipe(Effect.forkScoped({ startImmediately: true }));
    yield* test.request("GET", "/v1/hub");
    const next = yield* protocol.connect;
    expect(
      yield* test.session.publishFacts({
        checkoutId: "bridge-first-checkout",
        threadId: "thread-recent",
      }),
    ).toBe("unavailable");
    expect(test.calls).toHaveLength(5);
    test.respond(() => undefined);
    test.setService(nextService);
    yield* socket.send(
      yield* protocol.credential(next.requestNonce, {
        service: nextService,
        port: nextService.port,
      }),
    );
    yield* test.request("POST", "/v1/consumer");
    yield* test.request("GET", "/v1/contexts");
    yield* test.request("GET", "/v1/hub");
    const facts = yield* test.request("POST", "/v1/contexts");
    expect(JSON.parse(String(facts.init.body))).toMatchObject({
      checkoutId: "bridge-next-checkout",
    });
    expect(
      yield* test.state((state) => state.status === "ready" && state.view.facts === "published"),
    ).toMatchObject({
      view: { instanceId: "bridge-next", contexts: bridgeContexts("bridge-next") },
    });
  }),
);

it.effect.each([
  { by: "Refresh", failures: 1, readsAfter: 2 },
  { by: "a second read", failures: 1, readsAfter: 2 },
  { by: "a third read", failures: 2, readsAfter: 3 },
  { by: "nothing", failures: 9, readsAfter: 3 },
])(
  "YR-04 a conversation made after the connection becomes selectable without another, by $by",
  ({ by, failures, readsAfter }) =>
    Effect.gen(function* () {
      const test = yield* harness();
      const bridge = fakeBusinessBridge();
      const recent = contexts.threads.find(({ threadId }) => threadId === "thread-recent")!;
      bridge.state.checkouts = [{ checkoutId: "made-later", path: recent.checkout }];
      test.respond(bridge.respond);
      test.registrations.atBridge = bridge.register;
      yield* ready(test);
      const isRead = ({ path, method }: { readonly path: string; readonly method: string }) =>
        method === "GET" && path === "/v1/contexts";
      const reads = () => test.calls.filter(isRead);
      const make = Effect.fnUntraced(function* (threadId: string) {
        test.setContexts({ ...contexts, threads: [...contexts.threads, { ...recent, threadId }] });
        yield* test.session.setPageOpen(true);
      });
      const listed = (threadId: string) =>
        test.state(
          (state) =>
            state.status === "ready" &&
            state.view.contexts.repositories.some(({ checkouts }) =>
              checkouts.some(({ threads }) => threads.includes(threadId)),
            ),
        );
      expect(reads()).toHaveLength(1);
      yield* make("thread-new");
      yield* listed("thread-new");
      expect(reads()).toHaveLength(2);
      expect(test.attempts()).toBe(1);

      // The first read after the next registration fails.
      const failed = yield* Deferred.make<void>();
      let left = failures;
      test.respond((request) => {
        if (!isRead(request) || left === 0) return bridge.respond(request);
        left -= 1;
        Deferred.doneUnsafe(failed, Effect.void);
        return new Response("Lost answer");
      });
      yield* make("thread-newer");
      yield* Deferred.await(failed);
      if (by === "Refresh") yield* test.session.refreshTargets([]);
      else yield* TestClock.adjust("10 seconds");
      if (by !== "nothing") yield* listed("thread-newer");
      yield* TestClock.adjust("20 seconds");
      expect(reads()).toHaveLength(2 + readsAfter);
      expect(test.attempts()).toBe(1);
    }),
);

it.effect("YR-05 stops on unsupported credentials until manual reconnect", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol, attempt } = yield* pair(test);
    yield* socket.send(
      yield* protocol.credential(attempt.requestNonce, {
        service: { ...service, contractVersion: 2 },
      }),
    );
    expect(yield* test.state((state) => state.status === "offline")).toMatchObject({
      reason: "contract_unsupported",
    });
    yield* TestClock.adjust(120_000);
    expect(test.calls).toEqual([]);
    expect(test.attempts()).toBe(1);
    expect(socket.sent.filter(({ type }) => type === "connect")).toHaveLength(1);
    yield* test.session.reconnect;
    const retry = socket.isClosed() ? yield* test.socket : socket;
    expect((yield* retry.next(retry === socket ? "contexts" : "open")).type).toBe(
      retry === socket ? "contexts" : "open",
    );
  }),
);

it.effect(
  "YR-06 keeps exact credentials and private keys out of storage, URLs, console and state",
  assertPrivateRun,
);

it.effect.each(["key", "audience", "socket"] as const)(
  "YR-07 closes on credentials for a different %s",
  (kind) =>
    Effect.gen(function* () {
      const test = yield* harness();
      const { socket, protocol, attempt } = yield* pair(test);
      const other = yield* generateSigningKey();
      const overrides =
        kind === "audience"
          ? { audience: other.thumbprint }
          : kind === "socket"
            ? { sid: yield* randomNonce }
            : {};
      yield* socket.send(
        yield* protocol.credential(
          attempt.requestNonce,
          overrides,
          kind === "key" ? other : test.signer,
        ),
      );
      expect(yield* test.state((state) => state.status === "offline")).toMatchObject({
        reason: "companion_untrusted",
      });
      expect(socket.isClosed()).toBe(true);
      expect(test.calls).toEqual([]);
    }),
);

it.effect("YR-07 closes on a challenge signed by a key other than the endpoint pin", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const socket = yield* start(test);
    yield* socket.next("open");
    const other = yield* generateSigningKey();
    yield* socket.send({
      type: "challenge",
      challenge: yield* signPayload("challenge", other, {
        sid: yield* randomNonce,
        nonce: yield* randomNonce,
        signThumbprint: other.thumbprint,
        encryptThumbprint: other.thumbprint,
      }),
    });
    expect(yield* test.state((state) => state.status === "offline")).toMatchObject({
      reason: "companion_untrusted",
    });
    expect(socket.isClosed()).toBe(true);
    expect(socket.sent.map(({ type }) => type)).toEqual(["open"]);
    expect(test.calls).toEqual([]);
  }),
);

it.effect("YR-07 ignores expired, foreign-request and duplicate credentials", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol, attempt } = yield* pair(test);
    yield* socket.send(yield* protocol.credential(attempt.requestNonce, { expires: 1 }));
    yield* socket.send(yield* protocol.credential(yield* randomNonce));
    const valid = yield* protocol.credential(attempt.requestNonce, {
      bearer: "fixture-valid-bearer",
    });
    yield* socket.send(valid);
    yield* socket.send(valid);
    expect(
      new Headers((yield* test.request("POST", "/v1/consumer")).init.headers).get("authorization"),
    ).toBe("Bearer fixture-valid-bearer");
    yield* test.request("GET", "/v1/contexts");
    yield* test.request("GET", "/v1/hub");
    yield* test.request("POST", "/v1/contexts");
    yield* test.state((state) => state.status === "ready" && state.view.facts === "published");
    const tick = yield* protocol.tick(1);
    expect(yield* protocol.alive).toEqual(tick);
    yield* test.request("POST", "/v1/consumer");
    expect(test.calls).toHaveLength(5);
  }),
);

it.effect.each(["missing checkout", "refused post"] as const)(
  "YR-08 stays ready with unavailable facts after %s",
  (scenario) =>
    Effect.gen(function* () {
      const test = yield* harness();
      if (scenario === "missing checkout") test.withoutContexts();
      else
        test.respond(({ method, path }) =>
          method === "POST" && path === "/v1/contexts"
            ? refusal(service.instanceId, "unknown_context")
            : undefined,
        );
      const { socket, protocol, attempt } = yield* pair(test);
      yield* socket.send(yield* protocol.credential(attempt.requestNonce));
      expect(
        yield* test.state(
          (state) => state.status === "ready" && state.view.facts === "unavailable",
        ),
      ).toMatchObject({ status: "ready" });
      expect(test.calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
        "POST /v1/consumer",
        "GET /v1/contexts",
        "GET /v1/hub",
        ...(scenario === "refused post" ? ["POST /v1/contexts"] : []),
      ]);
    }),
);

it.effect("YR-10 ignores a held HTTP response and credentials from a superseded attempt", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol, attempt } = yield* ready(test);
    const held = Promise.withResolvers<Response>();
    test.respond(({ path }) => (path === "/v1/hub" ? held.promise : undefined));
    const refresh = yield* test.session.refreshHub.pipe(
      Effect.forkScoped({ startImmediately: true }),
    );
    const staleRequest = yield* test.request("GET", "/v1/hub");
    yield* socket.send({ type: "lease_ended", reason: "renewal_failed" });
    const current = yield* protocol.connect;
    expect(current.counter).toBe(attempt.counter + 1);
    expect(staleRequest.init.signal?.aborted).toBe(true);
    test.respond(() => undefined);
    yield* socket.send(
      yield* protocol.credential(attempt.requestNonce, { bearer: "fixture-stale-bearer" }),
    );
    yield* socket.send(
      yield* protocol.credential(current.requestNonce, { bearer: "fixture-current-bearer" }),
    );
    const hello = yield* test.request("POST", "/v1/consumer");
    expect(new Headers(hello.init.headers).get("authorization")).toBe(
      "Bearer fixture-current-bearer",
    );
    yield* test.request("GET", "/v1/contexts");
    yield* test.request("GET", "/v1/hub");
    yield* test.request("POST", "/v1/contexts");
    const before = yield* test.state(
      (state) => state.status === "ready" && state.view.facts === "published",
    );
    held.resolve(
      envelope(service.instanceId, {
        registration: { status: "active", threadId: "stale", link: null },
      }),
    );
    yield* Fiber.await(refresh);
    yield* Effect.yieldNow;
    expect(yield* SubscriptionRef.get(test.session.state)).toEqual(before);
  }),
);

it.effect("YR-10 uses no credentials that arrive while the socket is closing", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol, attempt } = yield* pair(test);
    yield* socket.send(yield* protocol.credential(attempt.requestNonce));
    // Its answer is used only if the attempt has not taken the credentials before it.
    yield* socket.send({ type: "unavailable", counter: attempt.counter, reason: "bridge_busy" });
    socket.beginClose();
    expect(yield* test.state((state) => state.status === "offline")).toMatchObject({
      reason: "bridge_busy",
    });
    expect(test.calls).toHaveLength(0);
  }),
);

it.effect("YR-10 sends no hello for a tick that is checked while the socket is closing", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol } = yield* ready(test);
    const checked = Promise.withResolvers<void>();
    const verify = crypto.subtle.verify.bind(crypto.subtle);
    using _verify = vi.spyOn(crypto.subtle, "verify").mockImplementation(async (...input) => {
      const isValid = await verify(...input);
      socket.beginClose();
      checked.resolve();
      return isValid;
    });
    yield* protocol.tick(1);
    yield* Effect.promise(() => checked.promise);
    // The checks of the older message give a hello the time to be sent.
    yield* socket.send(yield* protocol.credential("older-request"));
    yield* socket.send({ type: "lease_ended", reason: "renewal_failed" });
    yield* test.state((state) => state.status === "offline");
    expect(test.calls).toHaveLength(4);
  }),
);

it.effect("YR-10 a closed socket ends the credentials before older messages are read", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol } = yield* ready(test);
    const held = Promise.withResolvers<Response>();
    test.respond(({ path }) => (path === "/v1/hub" ? held.promise : undefined));
    yield* test.session.refreshHub.pipe(Effect.forkScoped);
    const { init } = yield* test.request("GET", "/v1/hub");
    // Its decryption keeps the session from the close that follows.
    yield* socket.send(yield* protocol.credential("older-request"));
    yield* socket.close;
    expect(init.signal?.aborted).toBe(true);
    const target = { checkoutId: "bridge-first-checkout", threadId: "thread-recent" };
    expect(yield* test.session.publishFacts(target)).toBe("unavailable");
    expect(test.calls).toHaveLength(5);
  }),
);

it.effect("YR-11 replaces the companion pin and waits for explicit approval", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol } = yield* ready(test);
    const replacement = yield* generateSigningKey();
    test.setEndpoint(replacement.publicKey, 41212);
    yield* socket.close;
    expect(yield* test.state((state) => state.status === "approval")).toEqual({
      status: "approval",
      step: "companion_restarted",
      code: null,
    });
    yield* TestClock.adjust(90_000);
    expect(test.attempts()).toBe(1);
    expect(test.calls).toHaveLength(4);
    yield* test.session.askAgain;
    const retry = yield* test.socket;
    expect(retry.port).toBe(41212);
    const newProtocol = yield* handshake(retry, replacement, false);
    expect(newProtocol.open.signKey).toEqual(protocol.open.signKey);
    expect(newProtocol.open.encryptKey).toEqual(protocol.open.encryptKey);
    yield* retry.send({ type: "approval", state: "waiting" });
    expect(
      yield* test.state((state) => state.status === "approval" && state.step === "waiting"),
    ).toEqual({
      status: "approval",
      step: "waiting",
      code: newProtocol.code,
    });
  }),
);

it.effect.each(["declined", "timed_out", "dialog_failed", "capacity", "not_paired"] as const)(
  "YR-03 waits for Ask again after a %s refusal",
  (reason) =>
    Effect.gen(function* () {
      const test = yield* harness();
      const socket = yield* start(test);
      const protocol = yield* handshake(socket, test.signer, false);
      yield* socket.send({ type: "approval", state: "waiting" });
      yield* test.state((state) => state.status === "approval" && state.step === "waiting");
      yield* socket.send({ type: "refused", reason });
      const step = reason === "not_paired" ? "pairing_ended" : reason;
      yield* test.state((state) => state.status === "approval" && state.step === step);
      yield* socket.close;
      yield* TestClock.adjust(90_000);
      expect(test.attempts()).toBe(1);
      expect(test.calls).toEqual([]);
      yield* test.session.askAgain;
      const retry = yield* test.socket;
      expect(yield* retry.next("open")).toEqual(protocol.open);
    }),
);

it.effect("YR-03 expires an unanswered connect after 60 seconds", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    yield* pair(test);
    yield* TestClock.adjust(59_999);
    expect(yield* SubscriptionRef.get(test.session.state)).toEqual({ status: "connecting" });
    yield* TestClock.adjust(1);
    expect(yield* test.state((state) => state.status === "offline")).toMatchObject({
      reason: "expired",
    });
    expect(test.calls).toEqual([]);
  }),
);

it.effect.each(["unavailable", "lease_ended"] as const)(
  "YR-02 ends pairing without a retry on frontend_changed from %s",
  (type) =>
    Effect.gen(function* () {
      const test = yield* harness();
      const { socket, protocol, attempt } =
        type === "unavailable" ? yield* pair(test) : yield* ready(test);
      yield* socket.send(
        type === "unavailable"
          ? { type, reason: "frontend_changed", counter: attempt.counter }
          : { type, reason: "frontend_changed" },
      );
      yield* test.state((state) => state.status === "approval" && state.step === "pairing_ended");
      const count = test.calls.length;
      yield* test.session.operation("after-pairing-end").pipe(Effect.flip);
      yield* TestClock.adjust(90_000);
      expect(test.calls).toHaveLength(count);
      expect(test.attempts()).toBe(1);
      expect(socket.sent.filter(({ type }) => type === "connect")).toHaveLength(1);
      yield* test.session.askAgain;
      expect((yield* (yield* test.socket).next("open")).signKey).toEqual(protocol.open.signKey);
    }),
);

it.effect("YR-07 closes on a tick intended for a different socket", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    const { socket, protocol } = yield* ready(test);
    yield* protocol.tick(1, test.signer, yield* randomNonce);
    expect(yield* test.state((state) => state.status === "offline")).toMatchObject({
      reason: "companion_untrusted",
    });
    expect(socket.isClosed()).toBe(true);
    expect(test.calls).toHaveLength(4);
    expect(socket.sent.some(({ type }) => type === "alive")).toBe(false);
  }),
);

it.effect("YR-01 stays ready when the hub envelope reports damaged data", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    test.respond(({ path }) =>
      path === "/v1/hub" ? envelope(service.instanceId, null, { status: "damaged" }) : undefined,
    );
    yield* ready(test);
    expect(yield* SubscriptionRef.get(test.session.state)).toMatchObject({
      status: "ready",
      view: { hub: { status: "damaged", registration: null } },
    });
  }),
);
