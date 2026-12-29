import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { handshake, harness } from "./testkit/sessionHarness";

it.effect("YS-01 retains the first automatic approval until a proof is sent", () =>
  Effect.gen(function* () {
    const test = yield* harness();
    test.setEndpointFile(null);
    yield* TestClock.setTime(1_800_000_000_000);
    yield* test.session.setPageOpen(true);
    yield* TestClock.adjust(0);
    expect(test.endpointReads()).toBe(1);
    yield* TestClock.adjust(999);
    expect(test.endpointReads()).toBe(1);
    yield* TestClock.adjust(1);
    expect(test.endpointReads()).toBe(2);
    yield* TestClock.adjust(999);
    expect(test.endpointReads()).toBe(2);
    yield* TestClock.adjust(1);
    expect(test.endpointReads()).toBe(3);
    expect(yield* SubscriptionRef.get(test.session.state)).toMatchObject({
      status: "offline",
      reason: "companion_missing",
      wasConnected: false,
    });
    expect(test.attempts()).toBe(0);

    test.setEndpoint(test.signer.publicKey, 41211);
    yield* TestClock.adjust(4_999);
    expect(test.endpointReads()).toBe(3);
    yield* TestClock.adjust(1);
    const first = yield* test.socket;
    expect((yield* first.next("open")).resumeOnly).toBe(false);
    yield* first.close;
    expect(first.sent.map(({ type }) => type)).toEqual(["open"]);
    yield* test.state((state) => state.status === "offline");

    yield* TestClock.adjust(30_000);
    const second = yield* test.socket;
    const approval = yield* handshake(second, test.signer, false);
    yield* second.send({ type: "approval", state: "waiting" });
    expect(yield* test.state((state) => state.status === "approval")).toEqual({
      status: "approval",
      step: "waiting",
      code: approval.code,
    });
    yield* second.close;
    yield* test.state((state) => state.status === "offline");

    yield* TestClock.adjust(30_000);
    const third = yield* test.socket;
    yield* handshake(third, test.signer, true);
    yield* third.send({ type: "refused", reason: "not_paired" });
    yield* test.state((state) => state.status === "approval" && state.step === "pairing_ended");
    yield* third.close;
    yield* TestClock.adjust(60_000);
    expect(test.attempts()).toBe(3);
    expect(test.calls).toEqual([]);
  }),
);

it.effect.each([undefined, 0])(
  "YS-02 refuses helper revision %s without opening a socket",
  (helper) =>
    Effect.gen(function* () {
      const test = yield* harness();
      test.setEndpointFile({
        schema: 1,
        port: 41211,
        publicKey: test.signer.publicKey,
        ...(helper === undefined ? {} : { helper }),
      });
      yield* test.session.setPageOpen(true);
      yield* TestClock.adjust(0);
      expect(test.endpointReads()).toBe(1);
      expect(yield* SubscriptionRef.get(test.session.state)).toMatchObject({
        status: "offline",
        reason: "helper_outdated",
        wasConnected: false,
      });
      yield* TestClock.adjust(4_999);
      expect(test.endpointReads()).toBe(1);
      yield* TestClock.adjust(1);
      expect(test.endpointReads()).toBe(2);
      expect(test.attempts()).toBe(0);
      expect(test.snapshots.some((state) => state.status === "approval")).toBe(false);
      expect(test.calls).toEqual([]);
    }),
);
