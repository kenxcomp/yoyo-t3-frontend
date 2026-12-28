import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Jose from "jose";

import {
  ChallengePayload,
  ConnectPayload,
  CredentialsPayload,
  ProofPayload,
  PublicKeyJwk,
  TickPayload,
} from "./companion.ts";

const closed = { onExcessProperty: "error" } as const;
/** Each purpose has its own `typ`, so that a signature for one purpose is invalid for another. */
const SIGNED = {
  challenge: {
    typ: "yoyo-challenge+jws",
    decode: Schema.decodeUnknownPromise(ChallengePayload, closed),
  },
  proof: { typ: "yoyo-proof+jws", decode: Schema.decodeUnknownPromise(ProofPayload, closed) },
  connect: { typ: "yoyo-connect+jws", decode: Schema.decodeUnknownPromise(ConnectPayload, closed) },
  tick: { typ: "yoyo-tick+jws", decode: Schema.decodeUnknownPromise(TickPayload, closed) },
  alive: { typ: "yoyo-alive+jws", decode: Schema.decodeUnknownPromise(TickPayload, closed) },
  credentials: {
    typ: "yoyo-credentials+jws",
    decode: Schema.decodeUnknownPromise(CredentialsPayload, closed),
  },
} as const;
interface SignedPayloads {
  readonly challenge: typeof ChallengePayload.Type;
  readonly proof: typeof ProofPayload.Type;
  readonly connect: typeof ConnectPayload.Type;
  readonly tick: typeof TickPayload.Type;
  readonly alive: typeof TickPayload.Type;
  readonly credentials: CredentialsPayload;
}
export type SignedPurpose = keyof SignedPayloads;
export type SignedPayload<P extends SignedPurpose> = SignedPayloads[P];

const SEALED_TYP = "yoyo-credentials+jwe";
const CODE_LABEL = "yoyo-companion/confirmation-code/v1";
/** Crockford's alphabet has no I, L, O and U, so a code is easy to compare by eye. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export class PairingError extends Schema.TaggedError<PairingError>()("PairingError", {
  operation: Schema.Literals(["generate", "thumbprint", "sign", "verify", "seal", "open", "code"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The pairing step "${this.operation}" failed.`;
  }
}

const attempt = <A>(operation: PairingError["operation"], run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new PairingError({ operation, cause }) });

/** The private key cannot be exported, so no code can write it anywhere. */
export interface PairingKey {
  readonly privateKey: CryptoKey;
  readonly publicKey: PublicKeyJwk;
  /** RFC 7638, SHA-256, 43 characters. */
  readonly thumbprint: string;
}

const decodePublicKey = Schema.decodeUnknownPromise(PublicKeyJwk);
const publicPart = ({ kty, crv, x, y }: Jose.JWK) => decodePublicKey({ kty, crv, x, y });

export const keyThumbprint = (key: PublicKeyJwk): Effect.Effect<string, PairingError> =>
  attempt("thumbprint", () => Jose.calculateJwkThumbprint({ ...key }, "sha256"));

const generateKey = Effect.fn("Pairing.generateKey")(function* (algorithm: "ES256" | "ECDH-ES") {
  const { privateKey, publicKey } = yield* attempt("generate", async () => {
    const pair = await Jose.generateKeyPair(algorithm, { crv: "P-256", extractable: false });
    return {
      privateKey: pair.privateKey,
      publicKey: await publicPart(await Jose.exportJWK(pair.publicKey)),
    };
  });
  const thumbprint = yield* keyThumbprint(publicKey);
  return { privateKey, publicKey, thumbprint } satisfies PairingKey;
});

export const generateSigningKey = () => generateKey("ES256");
export const generateEncryptionKey = () => generateKey("ECDH-ES");

export const randomNonce = Effect.sync(() =>
  Jose.base64url.encode(crypto.getRandomValues(new Uint8Array(32))),
);

export const signPayload = Effect.fn("Pairing.sign")(function* <P extends SignedPurpose>(
  purpose: P,
  key: Pick<PairingKey, "privateKey">,
  payload: SignedPayload<P>,
) {
  return yield* attempt("sign", () =>
    new Jose.CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
      .setProtectedHeader({ alg: "ES256", typ: SIGNED[purpose].typ })
      .sign(key.privateKey),
  );
});

export const verifyPayload = Effect.fn("Pairing.verify")(function* <P extends SignedPurpose>(
  purpose: P,
  signer: PublicKeyJwk,
  token: string,
) {
  return yield* attempt("verify", async (): Promise<SignedPayload<P>> => {
    const { payload, protectedHeader } = await Jose.compactVerify(
      token,
      await Jose.importJWK(signer, "ES256"),
      { algorithms: ["ES256"] },
    );
    // jose compares `typ` only for JWTs.
    if (protectedHeader.typ !== SIGNED[purpose].typ) throw new TypeError("Unexpected token type.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
    return (await SIGNED[purpose].decode(JSON.parse(text))) as SignedPayload<P>;
  });
});

/** Signs for the audience and then encrypts to it, so that only the asking renderer can read it. */
export const sealCredentials = Effect.fn("Pairing.seal")(function* (input: {
  readonly payload: CredentialsPayload;
  readonly signer: Pick<PairingKey, "privateKey">;
  readonly recipient: PublicKeyJwk;
}) {
  const signed = yield* signPayload("credentials", input.signer, input.payload);
  return yield* attempt("seal", async () =>
    new Jose.CompactEncrypt(new TextEncoder().encode(signed))
      .setProtectedHeader({ alg: "ECDH-ES", enc: "A256GCM", typ: SEALED_TYP })
      .encrypt(await Jose.importJWK(input.recipient, "ECDH-ES")),
  );
});

export const openCredentials = Effect.fn("Pairing.open")(function* (input: {
  readonly token: string;
  readonly recipient: Pick<PairingKey, "privateKey">;
  readonly signer: PublicKeyJwk;
}) {
  const signed = yield* attempt("open", async () => {
    const { plaintext, protectedHeader } = await Jose.compactDecrypt(
      input.token,
      input.recipient.privateKey,
      { keyManagementAlgorithms: ["ECDH-ES"], contentEncryptionAlgorithms: ["A256GCM"] },
    );
    if (protectedHeader.typ !== SEALED_TYP) throw new TypeError("Unexpected token type.");
    return new TextDecoder().decode(plaintext);
  });
  return yield* verifyPayload("credentials", input.signer, signed);
});

/**
 * The code that the page and the native dialog show. The renderer commits to its keys before it
 * learns `nonce`, so it cannot search for keys that give a wanted code.
 */
export const confirmationCode = Effect.fn("Pairing.confirmationCode")(function* (input: {
  readonly signThumbprint: string;
  readonly encryptThumbprint: string;
  readonly companionThumbprint: string;
  readonly sid: string;
  readonly nonce: string;
}) {
  const bytes = yield* attempt("code", () =>
    crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        [
          CODE_LABEL,
          input.signThumbprint,
          input.encryptThumbprint,
          input.companionThumbprint,
          input.sid,
          input.nonce,
        ].join("\n"),
      ),
    ),
  );
  const bits = Array.from(new Uint8Array(bytes, 0, 5), (byte) =>
    byte.toString(2).padStart(8, "0"),
  ).join("");
  const letters = Array.from(
    { length: 8 },
    (_, index) => CODE_ALPHABET[Number.parseInt(bits.slice(index * 5, index * 5 + 5), 2)],
  ).join("");
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
});
