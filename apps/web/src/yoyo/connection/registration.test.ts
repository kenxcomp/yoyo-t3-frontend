import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { makeRegistration } from "./registration";

const at = (...rows: ReadonlyArray<readonly [threadId: string, checkout: string]>) => ({
  projects: [],
  threads: rows.map(([threadId, checkout]) => ({ threadId, checkout, projectId: null })),
});
const confirmed = (count: number, ...missing: ReadonlyArray<string>) =>
  ({ type: "registered", count, missing }) as const;

it.effect("YX-04 only the contexts that were sent last prove a folder", () =>
  Effect.gen(function* () {
    const registration = makeRegistration();
    registration.noteSent(at(["moved", "/old"]));
    const waiting = yield* Effect.forkChild(registration.folderOf("moved"), {
      startImmediately: true,
    });
    registration.noteSent(at(["moved", "/new"], ["skipped", "/none"]));
    registration.confirm(confirmed(1));
    yield* TestClock.adjust("9 seconds");
    expect(waiting.pollUnsafe()).toBeUndefined();
    registration.confirm(confirmed(2, "skipped"));
    expect(yield* Fiber.join(waiting)).toBe("/new");
    expect(yield* registration.folderOf("skipped")).toBeNull();
    expect(yield* registration.folderOf("unsent")).toBeNull();

    registration.noteSent(at(["moved", "/new"]));
    const late = yield* Effect.forkChild(registration.folderOf("moved"), {
      startImmediately: true,
    });
    yield* TestClock.adjust("10 seconds");
    expect(yield* Fiber.join(late)).toBeNull();
    const cut = yield* Effect.forkChild(registration.folderOf("moved"), {
      startImmediately: true,
    });
    registration.end();
    expect(yield* Fiber.join(cut)).toBeNull();
  }),
);
