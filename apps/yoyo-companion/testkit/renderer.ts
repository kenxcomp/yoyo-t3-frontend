import {
  COMPANION_PATH,
  COMPANION_SUBPROTOCOL,
  decodeCompanionMessage,
  encodeRendererMessage,
  type CompanionMessage,
  type EndpointFile,
  type RendererMessage,
} from "@t3tools/yoyo-link/companion";
import {
  confirmationCode,
  generateEncryptionKey,
  generateSigningKey,
  keyThumbprint,
  openCredentials,
  randomNonce,
  signPayload,
  verifyPayload,
  type SignedPayload,
} from "@t3tools/yoyo-link/pairing";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import WebSocket from "ws";

import { inbox } from "./inbox.ts";

export const rendererKeys = Effect.gen(function* () {
  return { sign: yield* generateSigningKey(), encrypt: yield* generateEncryptionKey() };
});
type Keys = Effect.Success<typeof rendererKeys>;

export const openRenderer = Effect.fn("TestRenderer.open")(function* (
  endpoint: EndpointFile,
  keys: Keys,
  options: { path?: string; origin?: string; host?: string } = {},
) {
  const received: CompanionMessage[] = [];
  const arrivals = inbox<string | null>();
  const opened = Promise.withResolvers<number>();
  const closed = Promise.withResolvers<void>();
  const ws = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${endpoint.port}${options.path ?? COMPANION_PATH}`,
        COMPANION_SUBPROTOCOL,
        {
          origin: options.origin ?? "t3code://app",
          headers: options.host ? { Host: options.host } : {},
        },
      );
      socket.on("open", () => opened.resolve(101));
      socket.on("unexpected-response", (_request, response) => {
        response.resume();
        opened.resolve(response.statusCode ?? 0);
        socket.terminate();
      });
      socket.on("error", opened.reject);
      socket.on("close", () => {
        arrivals.push(null);
        closed.resolve();
      });
      socket.on("message", (data) => arrivals.push(data.toString()));
      return socket;
    }),
    (socket) =>
      Effect.promise(async () => {
        socket.terminate();
        await closed.promise;
      }),
  );
  const status = yield* Effect.promise(() => opened.promise);
  const send = (message: RendererMessage) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          ws.send(encodeRendererMessage(message), (error) => (error ? reject(error) : resolve()));
        }),
    );
  type Confirmation = Extract<CompanionMessage, { type: "registered" }>;
  const confirmations: Confirmation[] = [];
  const nextMessage = Effect.gen(function* () {
    const line = yield* arrivals.take;
    if (line === null) return null;
    const result = yield* decodeCompanionMessage(line);
    received.push(result);
    return result;
  });
  /** A confirmed registration comes at its own time, so it is kept for `confirmation`. */
  const next = Effect.gen(function* () {
    let message = yield* nextMessage;
    while (message?.type === "registered") {
      confirmations.push(message);
      message = yield* nextMessage;
    }
    return message;
  });
  /** The oldest confirmation that was not asked for yet. Nothing else may come before it. */
  const confirmation = Effect.gen(function* () {
    const message = confirmations.shift() ?? (yield* nextMessage);
    if (message?.type !== "registered") {
      throw new Error(`Expected registered, received ${message?.type ?? "close"}`);
    }
    return message;
  });
  const expectMessage = <T extends CompanionMessage["type"]>(type: T) =>
    next.pipe(
      Effect.map((message) => {
        if (message?.type !== type)
          throw new Error(`Expected ${type}, received ${message?.type ?? "close"}`);
        return message as Extract<CompanionMessage, { type: T }>;
      }),
    );
  const prove = Effect.fn("TestRenderer.prove")(function* (resumeOnly = false) {
    if (status !== 101) throw new Error(`Expected upgrade 101, received ${status}`);
    yield* send({
      type: "open",
      version: 1,
      locale: "en",
      resumeOnly,
      signKey: keys.sign.publicKey,
      encryptKey: keys.encrypt.publicKey,
    });
    const message = yield* expectMessage("challenge");
    const challenge = yield* verifyPayload("challenge", endpoint.publicKey, message.challenge);
    if (
      challenge.signThumbprint !== keys.sign.thumbprint ||
      challenge.encryptThumbprint !== keys.encrypt.thumbprint
    ) {
      throw new Error("The challenge does not match this renderer.");
    }
    const companionThumbprint = yield* keyThumbprint(endpoint.publicKey);
    const { sid, nonce } = challenge;
    const proof = { sid, nonce, companionThumbprint };
    const code = yield* confirmationCode({ ...challenge, companionThumbprint });
    return { sid, proof, code };
  });
  const credentials = expectMessage("credentials").pipe(
    Effect.flatMap(({ token }) =>
      openCredentials({ token, signer: endpoint.publicKey, recipient: keys.encrypt }),
    ),
  );
  const tick = expectMessage("tick").pipe(
    Effect.flatMap(({ tick }) => verifyPayload("tick", endpoint.publicKey, tick)),
  );
  const connect = Effect.fn("TestRenderer.connect")(function* (
    sid: string,
    counter: number,
    lifetime = 60_000,
  ) {
    const requestNonce = yield* randomNonce;
    const expires = (yield* Clock.currentTimeMillis) + lifetime;
    const request = yield* signPayload("connect", keys.sign, {
      sid,
      counter,
      requestNonce,
      expires,
    });
    const message = { type: "connect", request } as const;
    yield* send(message);
    return { message, requestNonce, expires };
  });
  const alive = Effect.fn("TestRenderer.alive")(function* (tickPayload: SignedPayload<"alive">) {
    const answer = yield* signPayload("alive", keys.sign, tickPayload);
    const message = { type: "alive", answer } as const;
    yield* send(message);
    return message;
  });
  /** The pong shows that all earlier messages arrived, and one signature check gives them time. */
  const settled = Effect.gen(function* () {
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          ws.once("pong", () => resolve());
          ws.ping();
        }),
    );
    const payload = { sid: yield* randomNonce, counter: 1, nonce: yield* randomNonce };
    const answer = yield* signPayload("alive", keys.sign, payload);
    yield* verifyPayload("alive", keys.sign.publicKey, answer);
  });
  return {
    keys,
    status,
    settled,
    pause: Effect.sync(() => ws.pause()),
    resume: Effect.sync(() => ws.resume()),
    send,
    expectMessage,
    prove,
    credentials,
    tick,
    connect,
    alive,
    next,
    confirmation,
    received,
    closed: Effect.promise(() => closed.promise),
    close: Effect.promise(async () => {
      ws.close();
      await closed.promise;
    }),
  };
});
