import {
  COMPANION_LIMITS,
  type CompanionLocale,
  type CompanionMessage,
  decodeRendererMessage,
  encodeCompanionMessage,
  type RendererMessage,
} from "@t3tools/yoyo-link/companion";
import {
  confirmationCode,
  keyThumbprint,
  type PairingError,
  type PairingKey,
  randomNonce,
  signPayload,
  verifyPayload,
} from "@t3tools/yoyo-link/pairing";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";

import { logEvent } from "../log.ts";
import type { LeaseKeeper } from "./leaseKeeper.ts";
import type { PairedSocket, Pairing, Pairings, RendererKeys } from "./pairings.ts";
import type { RendererSocket } from "./transport.ts";

type Stage =
  | { readonly name: "new" }
  | {
      readonly name: "challenged";
      readonly keys: RendererKeys;
      readonly nonce: string;
      readonly locale: CompanionLocale;
      readonly resumeOnly: boolean;
    }
  | { readonly name: "deciding" }
  | { readonly name: "paired"; readonly pairing: Pairing };

/** The renderer broke the protocol. It learns nothing but the end of the socket. */
class ProtocolViolation extends Schema.TaggedError<ProtocolViolation>()("ProtocolViolation", {
  /** Signed by another key than the one that the user approved. */
  isForged: Schema.Boolean,
}) {
  override get message(): string {
    return "The renderer sent an invalid message.";
  }
}

const violation = new ProtocolViolation({ isForged: false });

const isForged = (error: PairingError) =>
  typeof error.cause === "object" &&
  error.cause !== null &&
  "code" in error.cause &&
  error.cause.code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED";

const verified = <A>(token: Effect.Effect<A, PairingError>) =>
  token.pipe(Effect.mapError((error) => new ProtocolViolation({ isForged: isForged(error) })));

export interface ConnectionServices {
  readonly key: PairingKey;
  readonly pairings: Pairings;
  readonly leases: LeaseKeeper;
  /** Runs an effect that is interrupted with the companion, but not with its socket. */
  readonly fork: (effect: Effect.Effect<void>) => Fiber.Fiber<void>;
  /** Like `fork`, and the end of the companion waits for it. */
  readonly forkCleanup: (effect: Effect.Effect<void>) => void;
}

export interface Connection {
  /** The protocol of one socket, until the socket or the companion ends. */
  readonly run: Effect.Effect<void>;
  readonly close: () => void;
}

export const makeConnection = (
  { fork, forkCleanup, key, leases, pairings }: ConnectionServices,
  renderer: RendererSocket,
): Connection => {
  const send = (message: CompanionMessage) => renderer.send(encodeCompanionMessage(message));
  let stage: Stage = { name: "new" };
  let lastCounter = 0;
  /** The dialog or the newest attempt. Neither goes on without its socket. */
  let work: Fiber.Fiber<void> | null = null;
  let isDetached = false;

  const close = () => {
    renderer.close();
    if (isDetached) return;
    isDetached = true;
    work?.interruptUnsafe();
    if (stage.name !== "paired") return;
    const { pairing } = stage;
    if (pairing.active === socket) pairing.active = null;
    forkCleanup(leases.revoke(pairing, socket));
  };

  const socket: PairedSocket = {
    sid: "",
    send,
    close,
    isOpen: renderer.isOpen,
    sent: { contexts: { projects: [], threads: [] }, count: 0 },
    registered: null,
    registering: false,
    attempt: null,
    tickCount: 0,
    openTick: null,
  };

  /** A pairing has one active socket. The older one ends together with its lease. */
  const activate = (pairing: Pairing) => {
    const previous = pairing.active;
    stage = { name: "paired", pairing };
    pairing.active = socket;
    previous?.close();
    send({ type: "paired", consumerId: pairing.keys.signThumbprint });
  };

  const decide = Effect.fnUntraced(function* (
    asked: Extract<Stage, { readonly name: "challenged" }>,
  ) {
    const code = yield* confirmationCode({
      signThumbprint: asked.keys.signThumbprint,
      encryptThumbprint: asked.keys.encryptThumbprint,
      companionThumbprint: key.thumbprint,
      sid: socket.sid,
      nonce: asked.nonce,
    }).pipe(Effect.option);
    const decision = Option.isNone(code)
      ? ("dialog_failed" as const)
      : yield* pairings.approve({
          keys: asked.keys,
          code: code.value,
          locale: asked.locale,
          isOpen: renderer.isOpen,
          onStep: (state) => send({ type: "approval", state }),
        });
    if (typeof decision !== "string") {
      activate(decision);
      return yield* logEvent("pairing_approved");
    }
    yield* logEvent("pairing_refused", decision);
    send({ type: "refused", reason: decision });
    close();
  });

  const onOpen = Effect.fnUntraced(function* (
    message: Extract<RendererMessage, { readonly type: "open" }>,
  ) {
    const signThumbprint = yield* verified(keyThumbprint(message.signKey));
    const encryptThumbprint = yield* verified(keyThumbprint(message.encryptKey));
    socket.sid = yield* randomNonce;
    const nonce = yield* randomNonce;
    const challenge = yield* verified(
      signPayload("challenge", key, {
        sid: socket.sid,
        nonce,
        signThumbprint,
        encryptThumbprint,
      }),
    );
    stage = {
      name: "challenged",
      keys: {
        signKey: message.signKey,
        encryptKey: message.encryptKey,
        signThumbprint,
        encryptThumbprint,
      },
      nonce,
      locale: message.locale,
      resumeOnly: message.resumeOnly,
    };
    send({ type: "challenge", challenge });
  });

  const onProve = Effect.fnUntraced(function* (
    asked: Extract<Stage, { readonly name: "challenged" }>,
    proof: string,
  ) {
    const payload = yield* verified(verifyPayload("proof", asked.keys.signKey, proof));
    if (
      payload.sid !== socket.sid ||
      payload.nonce !== asked.nonce ||
      payload.companionThumbprint !== key.thumbprint
    ) {
      return yield* violation;
    }
    const pairing = pairings.find(asked.keys);
    if (pairing !== null) return activate(pairing);
    if (asked.resumeOnly) {
      send({ type: "refused", reason: "not_paired" });
      return close();
    }
    stage = { name: "deciding" };
    work = fork(decide(asked));
  });

  const onConnect = Effect.fnUntraced(function* (pairing: Pairing, request: string) {
    const payload = yield* verified(verifyPayload("connect", pairing.keys.signKey, request));
    if (payload.sid !== socket.sid) return yield* violation;
    if (payload.counter <= lastCounter) return;
    const now = yield* Clock.currentTimeMillis;
    if (payload.expires > now + COMPANION_LIMITS.connectMs) return yield* violation;
    lastCounter = payload.counter;
    const attempt = {
      counter: payload.counter,
      requestNonce: payload.requestNonce,
      expires: payload.expires,
    };
    socket.attempt = attempt;
    socket.openTick = null;
    // A lease that the older attempt is just getting is revoked by that attempt itself.
    work?.interruptUnsafe();
    work = fork(leases.connect(pairing, socket, attempt));
  });

  const onAlive = Effect.fnUntraced(function* (pairing: Pairing, answer: string) {
    const payload = yield* verified(verifyPayload("alive", pairing.keys.signKey, answer));
    if (payload.sid !== socket.sid) return yield* violation;
    const tick = socket.openTick;
    if (tick === null || payload.counter !== tick.counter || payload.nonce !== tick.nonce) return;
    socket.openTick = null;
    fork(leases.renew(pairing, socket, tick));
  });

  const onPaired = Effect.fnUntraced(function* (pairing: Pairing, message: RendererMessage) {
    switch (message.type) {
      case "contexts":
        socket.sent = { contexts: message.contexts, count: socket.sent.count + 1 };
        fork(leases.shareContexts(pairing, socket));
        return;
      case "connect":
        return yield* onConnect(pairing, message.request);
      case "alive":
        return yield* onAlive(pairing, message.answer);
      case "release":
        // The window can be gone already, so the socket may be closed here.
        if (pairing.active === socket) pairings.end(pairing);
        yield* logEvent("pairing_ended", "released");
        return close();
      default:
        return yield* violation;
    }
  });

  const onMessage = Effect.fnUntraced(function* (text: string) {
    const isLong = Buffer.byteLength(text) > COMPANION_LIMITS.messageBytes;
    if (isLong && stage.name !== "paired") return yield* violation;
    const message = yield* decodeRendererMessage(text).pipe(Effect.mapError(() => violation));
    if (isLong && message.type !== "contexts") return yield* violation;
    if (stage.name === "paired") return yield* onPaired(stage.pairing, message);
    if (stage.name === "new" && message.type === "open") return yield* onOpen(message);
    if (stage.name === "challenged" && message.type === "prove") {
      return yield* onProve(stage, message.proof);
    }
    return yield* violation;
  });

  const refuseUnproven = Effect.sleep(COMPANION_LIMITS.unprovenSocketMs).pipe(
    Effect.andThen(
      Effect.sync(() => {
        if (stage.name === "new" || stage.name === "challenged") close();
      }),
    ),
  );

  const readAll = Effect.gen(function* () {
    while (true) {
      const next = yield* Queue.take(renderer.messages).pipe(Effect.option);
      if (Option.isNone(next) || renderer.isClosedHere()) return;
      yield* onMessage(next.value);
    }
  }).pipe(
    Effect.catchTags({
      ProtocolViolation: (error) => {
        if (!error.isForged || stage.name !== "paired") return Effect.void;
        const { pairing } = stage;
        if (pairing.active !== socket) return Effect.void;
        pairings.end(pairing);
        return logEvent("pairing_ended", "invalid_signature");
      },
    }),
    Effect.ensuring(Effect.sync(close)),
  );

  return {
    run: Effect.forkChild(refuseUnproven, { startImmediately: true }).pipe(
      Effect.andThen(readAll),
      Effect.withSpan("SessionServer.connection"),
    ),
    close,
  };
};
