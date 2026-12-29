import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Compute the discovery path independently from BridgeControl.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodePath from "node:path";

import { inbox } from "./inbox.ts";

type Request = Record<string, unknown>;
const failed = (code: string) => ({ ok: false, error: { code, message: code } });

export const fakeBridge = Effect.fn("TestBridge.open")(function* (input: {
  home: string;
  t3Home: string;
  uid: number;
  shortSocketRoot: string;
}) {
  const clock = yield* Clock.Clock;
  const key = NodeCrypto.createHash("sha256").update(input.t3Home).digest("hex").slice(0, 16);
  const runtime = NodePath.join(input.home, ".config/t3-workflow/native-bridge", key);
  const discovery = NodePath.join(runtime, "discovery.json");
  const normal = NodePath.join(runtime, "c.sock");
  const controlSocket =
    Buffer.byteLength(normal) <= 100
      ? normal
      : NodePath.join(input.shortSocketRoot, `yoyo-nb-${input.uid}`, `${key}.sock`);
  const service = {
    instanceId: "bridge-first",
    address: "127.0.0.1",
    port: 40101,
    contractVersion: 1,
    source: "1".repeat(64),
    pid: process.pid,
    startedAt: "2026-12-28T00:00:00Z",
  };
  const bearer = "fixture-bearer";
  const calls: Request[] = [];
  const arrivals = new Map<string, ReturnType<typeof inbox<Request>>>();
  const replies = new Map<string, ReturnType<typeof inbox<Request>>>();
  const held = new Map<string, Promise<void>>();
  const refused = new Set<string>();
  const leases = new Map<string, { consumer: unknown; expires: number }>();
  const registrations: Request[] = [];
  let serial = 0;
  let draining = false;
  const matches = (lease: string) =>
    (leases.get(lease)?.expires ?? -1) > clock.currentTimeMillisUnsafe();
  const events = (op: string, stream = arrivals) => {
    const existing = stream.get(op);
    if (existing) return existing;
    const next = inbox<Request>();
    stream.set(op, next);
    return next;
  };
  const reply = (request: Request) => {
    if (request.op === "status") return { ok: true, service, draining };
    if (draining) return failed("draining");
    if (refused.delete(String(request.op))) return failed("busy");
    if (request.op === "context.register") {
      return registrations.shift() ?? { ok: true, repositories: [], skipped: [] };
    }
    if (request.instanceId !== service.instanceId) return failed("instance_changed");
    const expires = clock.currentTimeMillisUnsafe() + 45_000;
    if (request.op === "lease.issue") {
      const lease = `lease-${++serial}`;
      for (const [token, entry] of leases) {
        if (entry.consumer === request.consumerId) leases.delete(token);
      }
      leases.set(lease, { consumer: request.consumerId, expires });
      return { ok: true, lease, expiresInSeconds: 45 };
    }
    const token = request.lease;
    if (typeof token !== "string" || !matches(token)) return failed("lease_required");
    if (request.op === "lease.renew") {
      const entry = leases.get(token);
      if (entry) entry.expires = expires;
      return { ok: true, expiresInSeconds: 45 };
    }
    if (request.op === "lease.revoke") {
      leases.delete(token);
      return { ok: true };
    }
    return failed("invalid_request");
  };

  const sockets = new Set<NodeNet.Socket>();
  const server = NodeNet.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8");
    let line = "";
    socket.on("data", (chunk: string) => {
      line += chunk;
      const end = line.indexOf("\n");
      if (end < 0) return;
      socket.removeAllListeners("data");
      const request = JSON.parse(line.slice(0, end)) as Request;
      const op = String(request.op);
      const gate = held.get(op);
      held.delete(op);
      calls.push(request);
      events(op).push(request);
      void (gate ?? Promise.resolve()).then(() => {
        const result = Buffer.byteLength(line) > 1024 * 1024 ? failed("too_large") : reply(request);
        socket.end(JSON.stringify(result) + "\n");
        events(op, replies).push(request);
      });
    });
  });
  const writeRecord = (overrides: Request = {}) =>
    Effect.promise(() =>
      NodeFSP.writeFile(
        discovery,
        // oxlint-disable-next-line effecttsgo/global-json-in-effect -- The wire fixture contains only JSON data.
        JSON.stringify({
          ...service,
          schema: 1,
          startIdentity: "test-start",
          controlSocket,
          bearer,
          ...overrides,
        }),
        { mode: 0o600 },
      ),
    );
  yield* Effect.promise(async () => {
    await NodeFSP.mkdir(runtime, { recursive: true, mode: 0o700 });
    await NodeFSP.mkdir(NodePath.dirname(controlSocket), { recursive: true, mode: 0o700 });
  });
  yield* Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen(controlSocket, resolve);
        }),
    ),
    () =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => resolve());
          }),
      ),
  );
  yield* Effect.promise(() => NodeFSP.chmod(controlSocket, 0o600));
  yield* writeRecord();

  return {
    calls,
    controlSocket,
    discovery,
    runtime,
    bearer,
    writeRecord,
    matches,
    service: () => ({ ...service }),
    next: (op: string) => events(op).take,
    replied: (op: string) => events(op, replies).take,
    hold(op: string) {
      const gate = Promise.withResolvers<void>();
      held.set(op, gate.promise);
      return gate.resolve;
    },
    refuseOnce: (op: string) => {
      refused.add(op);
    },
    /** The whole reply of the next registration that is not refused. */
    answerRegistration: (answer: Request) => {
      registrations.push(answer);
    },
    draining: () => {
      draining = true;
    },
    removeRecord: Effect.promise(() => NodeFSP.unlink(discovery)),
    restart: Effect.gen(function* () {
      service.instanceId = "bridge-restarted";
      service.port++;
      leases.clear();
      yield* writeRecord();
    }),
  };
});
