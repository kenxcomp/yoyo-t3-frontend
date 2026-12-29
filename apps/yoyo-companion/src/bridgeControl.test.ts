import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";

import fixture from "../fixtures/context-register.json" with { type: "json" };
import { bridgeScenario, approve, begin, sessionScenario } from "../testkit/scenario.ts";
import { BridgeControl } from "./BridgeControl.ts";
import { frontendDigest } from "./DesktopFrontend.ts";

it.effect.each([
  ["missing", "discovery_invalid"],
  ["stale", "discovery_invalid"],
  ["foreign-mode", "discovery_invalid"],
  ["symlinked", "discovery_invalid"],
  ["draining", "bridge_failed"],
  ["wrong-instance", "discovery_invalid"],
  ["shared-short-folder", "discovery_invalid"],
] as const)("YC-10 rejects %s discovery after a single retry", ([state, reason]) =>
  Effect.gen(function* () {
    const env = yield* bridgeScenario(state === "shared-short-folder");
    switch (state) {
      case "missing":
        yield* env.bridge.removeRecord;
        break;
      case "stale":
        yield* env.bridge.writeRecord({ pid: env.bridge.service().pid + 1 });
        break;
      case "foreign-mode":
        yield* Effect.promise(() => NodeFSP.chmod(env.bridge.discovery, 0o644));
        break;
      case "symlinked":
        yield* Effect.promise(async () => {
          const copy = env.bridge.discovery + ".real";
          await NodeFSP.rename(env.bridge.discovery, copy);
          await NodeFSP.symlink(copy, env.bridge.discovery);
        });
        break;
      case "draining":
        env.bridge.draining();
        break;
      case "wrong-instance":
        yield* env.bridge.writeRecord({ instanceId: "foreign-instance" });
        break;
      case "shared-short-folder":
        yield* Effect.promise(() =>
          NodeFSP.chmod(NodePath.dirname(env.bridge.controlSocket), 0o755),
        );
        break;
    }
    const error = yield* BridgeControl.pipe(
      Effect.flatMap((control) => control.connect),
      Effect.flip,
      Effect.provide(env.bridgeLayer),
    );
    expect(error.reason).toBe(reason);
    expect(env.starter.count()).toBe(2);
    expect(env.bridge.calls.some(({ op }) => op === "lease.issue")).toBe(false);
  }),
);

it.effect("YC-10 uses the private short control socket when the standard path is too long", () =>
  Effect.gen(function* () {
    const env = yield* bridgeScenario(true);
    const connected = yield* BridgeControl.pipe(
      Effect.flatMap((control) => control.connect),
      Effect.provide(env.bridgeLayer),
    );
    expect(connected.controlSocket).toBe(env.bridge.controlSocket);
    expect(connected.service).toEqual(env.bridge.service());
    expect(env.bridge.calls).toEqual([{ op: "status", version: 1 }]);
  }),
);

it.effect("YC-12 frontend digests match Python for non-ASCII values and nested sorted keys", () =>
  Effect.sync(() => {
    expect(frontendDigest({ directory: "/例/é" })).toBe(
      "c0895770d3a5241f5f773714eb9c311cd7ce5bdeb3459a390a431cb68e4bc88c",
    );
    expect(frontendDigest({ z: [{ β: 2, a: "雪" }], a: { z: false, b: null } })).toBe(
      "2b3f430e8ae2746feff3d8ddc9e3e2bd90e78f01e07da7f41e950727bd201b2f",
    );
  }),
);

it.effect("YC-12 changing customFrontend before connect ends the existing pairing", () =>
  Effect.gen(function* () {
    const env = yield* sessionScenario;
    const { renderer } = yield* approve(env);
    yield* env.home.select(env.home.home);
    yield* renderer.connect(renderer.sid, 1);
    expect(yield* renderer.expectMessage("unavailable")).toMatchObject({
      reason: "frontend_changed",
      counter: 1,
    });
    expect(yield* renderer.next).toBeNull();
    const again = yield* begin(env.endpoint, renderer.keys, true);
    expect(yield* again.expectMessage("refused")).toMatchObject({ reason: "not_paired" });
    expect(env.bridge.calls).toEqual([]);
  }),
);

it.effect("YC-16 registration sends the frozen bridge request with ordered worktree contexts", () =>
  Effect.gen(function* () {
    const env = yield* bridgeScenario();
    yield* Effect.gen(function* () {
      const control = yield* BridgeControl;
      yield* control.registerContexts(yield* control.connect, fixture.contexts);
    }).pipe(Effect.provide(env.bridgeLayer));
    expect(yield* env.bridge.next("context.register")).toEqual(fixture.request);
  }),
);

it.effect("YC-16 a registration names the skipped threads, and an unreadable reply fails", () =>
  Effect.gen(function* () {
    const env = yield* bridgeScenario();
    const reply = { ok: true, repositories: [] };
    const { threadId } = fixture.contexts.threads[0]!;
    const row = { projectId: null, threadId, reason: "unreadable" };
    const project = { projectId: "project", threadId: null, reason: "not_a_checkout" };
    yield* Effect.gen(function* () {
      const control = yield* BridgeControl;
      const connection = yield* control.connect;
      const register = control.registerContexts(connection, fixture.contexts);
      env.bridge.answerRegistration({ ...reply, skipped: [project, row] });
      expect(yield* register).toEqual([threadId]);
      for (const unreadable of [reply, { ...reply, skipped: [{ ...row, threadId: 1 }] }]) {
        env.bridge.answerRegistration(unreadable);
        expect(yield* Effect.flip(register)).toMatchObject({ reason: "bridge_failed" });
      }
    }).pipe(Effect.provide(env.bridgeLayer));
  }),
);

it.effect("YC-16 oversized registration removes oldest threads before oldest projects", () =>
  Effect.gen(function* () {
    const env = yield* bridgeScenario();
    // The longest texts that the bridge accepts for a project and for a checkout.
    const projects = Array.from({ length: 400 }, (_, index) => ({
      ...fixture.contexts.projects[0]!,
      id: `p${index}`,
      workspaceRoot: "/" + "雪".repeat(499),
      title: "雪".repeat(500),
    }));
    const threads = Array.from({ length: 3 }, (_, index) => ({
      threadId: `t${index}`,
      projectId: "p334",
      checkout: "/" + "雪".repeat(4095),
    }));
    const request = (remainingProjects: typeof projects, remainingThreads: typeof threads) => ({
      op: "context.register",
      version: 1,
      projectPages: [
        { requestedCursor: null, page: { projects: remainingProjects, nextCursor: null } },
      ],
      threads: remainingThreads,
    });
    const fits = (value: unknown) => Buffer.byteLength(JSON.stringify(value) + "\n") <= 1024 * 1024;
    const someProjects = projects.slice(0, 335);
    const registrations = yield* Effect.gen(function* () {
      const control = yield* BridgeControl;
      const connection = yield* control.connect;
      const lost = yield* control.registerContexts(connection, {
        projects: someProjects,
        threads,
      });
      expect(lost).toEqual(["t0", "t1"]);
      const first = yield* env.bridge.next("context.register");
      const allLost = yield* control.registerContexts(connection, { projects, threads });
      expect(allLost).toEqual(["t0", "t1", "t2"]);
      const second = yield* env.bridge.next("context.register");
      return [first, second] as const;
    }).pipe(Effect.provide(env.bridgeLayer));

    expect(registrations[0]).toEqual(request(someProjects, threads.slice(2)));
    expect(fits(registrations[0])).toBe(true);
    expect(fits(request(someProjects, threads.slice(1)))).toBe(false);

    const droppedProjects = projects.findIndex((_, index) =>
      fits(request(projects.slice(index), [])),
    );
    expect(droppedProjects).toBeGreaterThan(0);
    expect(registrations[1]).toEqual(request(projects.slice(droppedProjects), []));
  }),
);
