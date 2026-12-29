import * as Effect from "effect/Effect";

const HEX_DIGITS = 40;

const identityText = (...parts: readonly [string, string, string, number]) => JSON.stringify(parts);

const derive = Effect.fnUntraced(function* (
  prefix: string,
  [environmentId, key, attempt]: readonly [string, string, number],
) {
  const input = new TextEncoder().encode(identityText(prefix, environmentId, key, attempt));
  const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", input));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"));
  return prefix + hex.join("").slice(0, HEX_DIGITS);
});

/** The same attempt is the same command in every window, and T3 takes a command only once. */
export const messageIdentity = (environmentId: string, key: string, attempt: number) =>
  Effect.all({
    commandId: derive("yoyo-c-", [environmentId, key, attempt]),
    messageId: derive("yoyo-m-", [environmentId, key, attempt]),
  });
