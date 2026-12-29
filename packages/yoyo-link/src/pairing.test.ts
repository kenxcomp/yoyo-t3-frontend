import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Jose from "jose";

import type { CredentialsPayload, PublicKeyJwk } from "./companion.ts";
import {
  confirmationCode,
  generateEncryptionKey,
  generateSigningKey,
  keyThumbprint,
  openCredentials,
  randomNonce,
  sealCredentials,
  signPayload,
  verifyPayload,
} from "./pairing.ts";
import vectors from "./pairing.vectors.json" with { type: "json" };

const keys = vectors.keys as Record<"sign" | "encrypt" | "companion", PublicKeyJwk>;

describe("pairing", () => {
  // The thumbprints and the code were computed by a separate Python program.
  it.effect("YL-01 reads the fixed thumbprints, code, signature and sealed credentials", () =>
    Effect.gen(function* () {
      const thumbprints = {
        sign: yield* keyThumbprint(keys.sign),
        encrypt: yield* keyThumbprint(keys.encrypt),
        companion: yield* keyThumbprint(keys.companion),
      };
      assert.deepStrictEqual(thumbprints, vectors.thumbprints);
      const code = yield* confirmationCode({
        signThumbprint: thumbprints.sign,
        encryptThumbprint: thumbprints.encrypt,
        companionThumbprint: thumbprints.companion,
        sid: vectors.sid,
        nonce: vectors.nonce,
      });
      assert.strictEqual(code, vectors.code);
      assert.deepStrictEqual(
        yield* verifyPayload("proof", keys.sign, vectors.proof.token),
        vectors.proof.payload,
      );
      const privateKey = yield* Effect.promise(() =>
        Jose.importJWK(vectors.encryptPrivate, "ECDH-ES", { extractable: false }),
      );
      assert.deepStrictEqual(
        yield* openCredentials({
          token: vectors.credentials.token,
          recipient: { privateKey: privateKey as CryptoKey },
          signer: keys.companion,
        }),
        vectors.credentials.payload as CredentialsPayload,
      );
    }),
  );

  it.effect("YL-01 refuses another purpose, signer, recipient or field", () =>
    Effect.gen(function* () {
      const [signer, stranger] = yield* Effect.all([generateSigningKey(), generateSigningKey()]);
      const [recipient, other] = yield* Effect.all([
        generateEncryptionKey(),
        generateEncryptionKey(),
      ]);
      assert.isFalse(signer.privateKey.extractable);
      assert.isFalse(recipient.privateKey.extractable);
      const tick = { sid: yield* randomNonce, counter: 1, nonce: yield* randomNonce };
      const signed = yield* signPayload("tick", signer, tick);
      assert.deepStrictEqual(yield* verifyPayload("tick", signer.publicKey, signed), tick);
      yield* Effect.flip(verifyPayload("alive", signer.publicKey, signed));
      yield* Effect.flip(verifyPayload("tick", stranger.publicKey, signed));
      const extended = yield* signPayload("tick", signer, { ...tick, extra: 1 } as typeof tick);
      yield* Effect.flip(verifyPayload("tick", signer.publicKey, extended));

      const payload = vectors.credentials.payload as CredentialsPayload;
      const token = yield* sealCredentials({ payload, signer, recipient: recipient.publicKey });
      assert.notInclude(token, payload.bearer);
      yield* Effect.flip(openCredentials({ token, recipient: other, signer: signer.publicKey }));
      yield* Effect.flip(openCredentials({ token, recipient, signer: stranger.publicKey }));
      assert.deepStrictEqual(
        yield* openCredentials({ token, recipient, signer: signer.publicKey }),
        payload,
      );
    }),
  );
});
