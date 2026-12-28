import { expect, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { harness, ready } from "./sessionHarness";

export const assertPrivateRun = Effect.fn("SessionHarness.assertPrivateRun")(function* () {
  const test = yield* harness();
  const writes = vi.fn();
  const storage = () => ({
    getItem: vi.fn(() => null),
    setItem: writes,
    removeItem: vi.fn(),
    clear: vi.fn(),
  });
  const globals = yield* Effect.acquireRelease(
    Effect.sync(() => new DisposableStack()),
    (stack) => Effect.sync(() => stack.dispose()),
  );
  const locationWrites = vi.fn();
  const localStorage = storage();
  const sessionStorage = storage();
  for (const [key, value] of Object.entries({
    localStorage,
    sessionStorage,
    location: { href: "t3code://app/#/yoyo", assign: locationWrites, replace: locationWrites },
    history: { pushState: locationWrites, replaceState: locationWrites },
  })) {
    const property = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    globals.defer(() =>
      property
        ? Object.defineProperty(globalThis, key, property)
        : Reflect.deleteProperty(globalThis, key),
    );
  }
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  globals.defer(() => log.mockRestore());
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  globals.defer(() => info.mockRestore());
  const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
  globals.defer(() => debug.mockRestore());
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  globals.defer(() => warn.mockRestore());
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  globals.defer(() => error.mockRestore());
  const keys = vi.spyOn(crypto.subtle, "generateKey");
  globals.defer(() => keys.mockRestore());
  const { protocol } = yield* ready(test);
  yield* test.session.release;
  const { signKey, encryptKey } = protocol.open;
  const results = keys.mock.results.flatMap((result) =>
    result.type === "return" ? [result.value] : [],
  );
  const matches = yield* Effect.forEach(results, (generation) =>
    Effect.promise(async () => {
      const value = await generation;
      if (!("privateKey" in value)) return undefined;
      const publicKey = await crypto.subtle.exportKey("jwk", value.publicKey);
      return [signKey, encryptKey].some(({ x, y }) => x === publicKey.x && y === publicKey.y)
        ? value.privateKey
        : undefined;
    }),
  );
  const privateKeys = matches.filter((key) => key !== undefined);
  expect(privateKeys).toHaveLength(2);
  expect(privateKeys.every((key) => !key.extractable)).toBe(true);
  const observed = [
    localStorage,
    sessionStorage,
    writes.mock.calls,
    locationWrites.mock.calls,
    globalThis.location.href,
    log.mock.calls,
    info.mock.calls,
    debug.mock.calls,
    warn.mock.calls,
    error.mock.calls,
    test.calls.map(({ url }) => url),
    test.snapshots,
  ];
  assertNoSecrets(observed, privateKeys);
});

function assertNoSecrets(observed: unknown, privateKeys: readonly CryptoKey[]) {
  const seen = new WeakSet<object>();
  function visit(value: unknown) {
    expect(privateKeys.some((key) => value === key)).toBe(false);
    if (typeof value === "string") {
      expect(value).not.toContain("fixture-bearer-first");
      expect(value).not.toContain("fixture-lease-first");
    }
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    for (const [key, inner] of Object.entries(value)) {
      visit(key);
      visit(inner);
    }
  }
  visit(observed);
}
