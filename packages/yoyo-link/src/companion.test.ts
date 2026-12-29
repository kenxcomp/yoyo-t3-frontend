import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { COMPANION_LIMITS, decodeCompanionMessage, encodeCompanionMessage } from "./companion.ts";

it.effect("YL-05 the confirmation of 200 conversations with the longest names is one message", () =>
  Effect.gen(function* () {
    const text = (index: number, length: number) => `${index}`.padEnd(length, "雪");
    const message = {
      type: "registered",
      count: 1,
      missing: [],
      places: Array.from({ length: COMPANION_LIMITS.threads }, (_, index) => ({
        repository: text(index, 255),
        checkout: text(index, 255),
        branch: text(index, 500),
        threads: [text(index, 200)],
      })),
    } as const;
    const encoded = encodeCompanionMessage(message);
    assert.isBelow(Buffer.byteLength(encoded), COMPANION_LIMITS.contextsMessageBytes);
    assert.deepStrictEqual(yield* decodeCompanionMessage(encoded), message);
    // It stays closed, so a path could never go along unnoticed.
    const [place] = message.places;
    const open = { ...message, places: [{ ...place, path: "/private" }] };
    yield* Effect.flip(decodeCompanionMessage(JSON.stringify(open)));
  }),
);
