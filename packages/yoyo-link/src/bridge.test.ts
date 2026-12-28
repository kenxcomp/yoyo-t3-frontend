import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  BridgeErrorCode,
  BridgeHealth,
  BridgeHubRegistration,
  decodeBridgeData,
  decodeBridgeEnvelope,
} from "./bridge.ts";

const envelope = {
  version: 1,
  instanceId: "sample-instance",
  status: "ok",
  revision: "sample-revision",
  data: {},
  nextCursor: null,
};
const read = (changes: object) => decodeBridgeEnvelope(JSON.stringify({ ...envelope, ...changes }));

describe("bridge envelope", () => {
  it.effect("YL-02 reads every status and error code of the contract", () =>
    Effect.gen(function* () {
      const states = "ok empty missing busy damaged partial pending uncertain conflict error";
      for (const status of states.split(" ")) {
        assert.strictEqual((yield* read({ status, later: true })).status, status);
      }
      for (const code of BridgeErrorCode.literals) {
        const reply = yield* read({ status: "error", data: null, error: { code, message: "No." } });
        assert.strictEqual(reply.error?.code, code);
      }
      const { instanceId: _, ...early } = envelope;
      const refusal = yield* decodeBridgeEnvelope(
        JSON.stringify({
          ...early,
          status: "error",
          data: null,
          revision: null,
          error: { code: "unauthorized", message: "Unauthorized." },
        }),
      );
      assert.isUndefined(refusal.instanceId);
    }),
  );

  it.effect("YL-02 refuses another version, status, error code or shape", () =>
    Effect.gen(function* () {
      for (const changes of [
        { version: 2 },
        { version: "1" },
        { status: "fine" },
        { status: "error", error: { code: "teapot", message: "No." } },
        { status: "error", error: { code: "busy" } },
        { revision: 4 },
      ]) {
        assert.strictEqual((yield* Effect.flip(read(changes))).part, "envelope");
      }
      assert.strictEqual((yield* Effect.flip(decodeBridgeEnvelope("<html>"))).part, "envelope");
    }),
  );

  it.effect("YL-02 reads health and hub data and ignores fields of later modules", () =>
    Effect.gen(function* () {
      const capability = {
        mode: "embedded",
        reason: "connected",
        contractVersion: 1,
        t3: { version: "0.1.17" },
      };
      const service = {
        instanceId: "sample-instance",
        contractVersion: 1,
        source: "sample-source",
        pid: 4242,
        address: "127.0.0.1",
        port: 49152,
        startedAt: "2026-12-28T00:00:00Z",
      };
      const health = yield* read({ data: { service, capability } });
      assert.deepStrictEqual(yield* decodeBridgeData(BridgeHealth, health), {
        service,
        capability: { mode: "embedded", reason: "connected", contractVersion: 1 },
      });
      const registration = { status: "never" as const, threadId: null, link: null };
      const hub = yield* read({
        status: "missing",
        data: { registration: { ...registration, epoch: null }, bus: [], active: null },
      });
      assert.deepStrictEqual(yield* decodeBridgeData(BridgeHubRegistration, hub), { registration });
      const broken = yield* read({ data: { registration: { ...registration, status: "maybe" } } });
      assert.strictEqual(
        (yield* Effect.flip(decodeBridgeData(BridgeHubRegistration, broken))).part,
        "data",
      );
    }),
  );
});
