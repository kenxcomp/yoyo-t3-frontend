import {
  type CompanionLocale,
  type CompanionMessage,
  COMPANION_LIMITS,
  type CredentialsPayload,
  decodeCompanionMessage,
  encodeRendererMessage,
  type PublicKeyJwk,
  type RendererMessage,
  type YoyoContexts,
} from "@t3tools/yoyo-link/companion";
import {
  confirmationCode,
  openCredentials,
  type PairingKey,
  randomNonce,
  signPayload,
  verifyPayload,
} from "@t3tools/yoyo-link/pairing";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";

import { fitContexts } from "./contextsMessage";
import { approval, AttemptEnded, type Ending, offline } from "./ending";
import { makeRegistration, type Registration } from "./registration";
import type { YoyoTransport } from "./transport";

/** The keys of this window. They live as long as the session. */
export interface WindowKeys {
  readonly sign: PairingKey;
  readonly encrypt: PairingKey;
}
/** The companion key that this window trusts. */
export interface CompanionPin {
  readonly publicKey: PublicKeyJwk;
  readonly thumbprint: string;
}

export interface CompanionLink {
  readonly consumerId: string;
  readonly isOpen: () => boolean;
  readonly sendContexts: (contexts: YoyoContexts) => Effect.Effect<void, AttemptEnded>;
  /**
   * Where the bridge has this conversation, from the contexts that were sent last. It waits a
   * moment for the bridge, and null means that nothing proves a place.
   */
  readonly provenPlaceOf: Registration["placeOf"];
  /** For the read of the contexts that makes a confirmation a proof. */
  readonly beginListing: Registration["beginListing"];
  /**
   * One attempt. `counter` must be higher than in every earlier one. `adopt` takes the credentials
   * before the next message is read, so a tick that follows them already finds them in use.
   */
  readonly connect: <A>(
    counter: number,
    adopt: (credentials: CredentialsPayload) => A,
  ) => Effect.Effect<A, AttemptEnded>;
  readonly release: Effect.Effect<void>;
}

/** The companion answers this part without a person. */
const HANDSHAKE_LIMIT = "15 seconds";

const fail = (ending: Ending) => new AttemptEnded({ ending });
const unreachable = fail(offline("companion_unreachable", "at_once"));
const untrusted = fail(offline("companion_untrusted"));
/** A failed check never tells why, because its cause can hold the message. */
const trusted = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError(() => untrusted));

/**
 * Opens a socket and pairs it. The link lives in the scope of the caller. After the pairing
 * `onEnd` reports the end of the socket or of the pairing, at most once.
 */
export const openCompanionLink = Effect.fnUntraced(function* (input: {
  readonly transport: Pick<YoyoTransport["Service"], "openSocket">;
  readonly port: number;
  readonly pin: CompanionPin;
  readonly keys: WindowKeys;
  readonly locale: CompanionLocale;
  readonly resumeOnly: boolean;
  readonly onApproval: (step: "queued" | "waiting", code: string) => Effect.Effect<void>;
  /** True if the window still uses its lease. Only then is the tick answered. */
  readonly onTick: () => boolean;
  readonly onLeaseLost: () => void;
  /** The bridge has the contexts that were sent last. */
  readonly onRegistered: () => void;
  /** The socket is closed. `onEnd` follows after the messages that came before. */
  readonly onClose: () => void;
  readonly onEnd: (ending: Ending) => void;
}) {
  const { transport, pin, keys } = input;

  const handshake = Effect.gen(function* () {
    const socket = yield* transport
      .openSocket(input.port, input.onClose)
      .pipe(Effect.mapError(() => unreachable));
    const send = (message: RendererMessage) =>
      socket.send(encodeRendererMessage(message)).pipe(Effect.mapError(() => unreachable));
    const receive = socket.receive.pipe(
      Effect.mapError(() => unreachable),
      Effect.flatMap((text) => trusted(decodeCompanionMessage(text))),
    );
    yield* send({
      type: "open",
      version: 1,
      locale: input.locale,
      signKey: keys.sign.publicKey,
      encryptKey: keys.encrypt.publicKey,
      resumeOnly: input.resumeOnly,
    });
    const first = yield* receive;
    if (first.type !== "challenge") return yield* untrusted;
    const { sid, nonce, ...window } = yield* trusted(
      verifyPayload("challenge", pin.publicKey, first.challenge),
    );
    if (
      window.signThumbprint !== keys.sign.thumbprint ||
      window.encryptThumbprint !== keys.encrypt.thumbprint
    ) {
      return yield* untrusted;
    }
    const companionThumbprint = pin.thumbprint;
    const code = yield* trusted(confirmationCode({ ...window, companionThumbprint, sid, nonce }));
    const proof = yield* trusted(
      signPayload("proof", keys.sign, { sid, nonce, companionThumbprint }),
    );
    yield* send({ type: "prove", proof });
    return { isOpen: socket.isOpen, send, receive, sid, code, reply: yield* receive };
  });

  const { isOpen, send, receive, sid, code, ...answered } = yield* handshake.pipe(
    Effect.timeoutOrElse({ duration: HANDSHAKE_LIMIT, orElse: () => unreachable }),
  );
  let reply: CompanionMessage = answered.reply;
  while (reply.type === "approval") {
    yield* input.onApproval(reply.state, code);
    reply = yield* receive;
  }
  if (reply.type === "refused") {
    return yield* fail(approval(reply.reason === "not_paired" ? "pairing_ended" : reply.reason));
  }
  if (reply.type !== "paired" || reply.consumerId !== keys.sign.thumbprint) {
    return yield* untrusted;
  }

  let open: {
    readonly counter: number;
    readonly requestNonce: string;
    readonly adopt: (credentials: CredentialsPayload) => void;
    readonly refuse: (ending: Ending) => void;
  } | null = null;
  const registration = makeRegistration();
  yield* Effect.addFinalizer(() => Effect.sync(registration.end));
  /** Two messages in another order than their numbers would confirm the wrong contexts. */
  const oneContexts = yield* Semaphore.make(1);
  let ended = false;
  const end = (ending: Ending) => {
    if (ended) return;
    ended = true;
    registration.end();
    input.onEnd(ending);
  };

  const receiveCredentials = Effect.fnUntraced(function* (token: string) {
    const payload = yield* trusted(
      openCredentials({ token, recipient: keys.encrypt, signer: pin.publicKey }),
    );
    if (payload.sid !== sid || payload.audience !== keys.sign.thumbprint) return yield* untrusted;
    const now = yield* Clock.currentTimeMillis;
    // The companion revokes the lease with the socket, so credentials that are left over are void.
    if (!isOpen()) return;
    if (open === null || payload.requestNonce !== open.requestNonce || now >= payload.expires) {
      return;
    }
    const { adopt } = open;
    open = null;
    adopt(payload);
  });

  const ticks = yield* Queue.sliding<string>(1);
  let lastTick = 0;
  /** Ticks queue up while the computer sleeps. Only the newest one is worth an answer. */
  const answerTick = Effect.gen(function* () {
    const tick = yield* trusted(verifyPayload("tick", pin.publicKey, yield* Queue.take(ticks)));
    if (tick.sid !== sid) return yield* untrusted;
    if (tick.counter <= lastTick) return;
    lastTick = tick.counter;
    if (!isOpen() || !input.onTick()) return;
    const answer = yield* trusted(signPayload("alive", keys.sign, tick));
    yield* send({ type: "alive", answer });
  });

  const handle = Effect.fnUntraced(function* (message: CompanionMessage) {
    switch (message.type) {
      case "registered":
        if (registration.confirm(message)) input.onRegistered();
        return;
      case "credentials":
        return yield* receiveCredentials(message.token);
      case "unavailable": {
        if (message.reason === "frontend_changed") return yield* fail(approval("pairing_ended"));
        if (open === null || message.counter !== open.counter) return;
        const { refuse } = open;
        open = null;
        return refuse(offline(message.reason));
      }
      case "tick":
        yield* Queue.offer(ticks, message.tick);
        return;
      case "lease_ended":
        if (message.reason === "frontend_changed") return yield* fail(approval("pairing_ended"));
        return input.onLeaseLost();
      default:
        return yield* untrusted;
    }
  });

  const untilEnd = (step: Effect.Effect<void, AttemptEnded>) =>
    Effect.forever(step).pipe(
      Effect.catchTags({ AttemptEnded: ({ ending }) => Effect.sync(() => end(ending)) }),
      Effect.forkScoped,
    );
  yield* untilEnd(receive.pipe(Effect.flatMap(handle)));
  yield* untilEnd(answerTick);

  return {
    consumerId: reply.consumerId,
    isOpen: () => !ended,
    sendContexts: (contexts) =>
      oneContexts.withPermit(
        Effect.suspend(() => {
          const fitting = fitContexts(contexts);
          registration.noteSent(fitting);
          return send({ type: "contexts", contexts: fitting });
        }).pipe(Effect.uninterruptible),
      ),
    provenPlaceOf: registration.placeOf,
    beginListing: registration.beginListing,
    connect: Effect.fnUntraced(function* <A>(
      counter: number,
      adopt: (credentials: CredentialsPayload) => A,
    ) {
      const requestNonce = yield* randomNonce;
      const expires = (yield* Clock.currentTimeMillis) + COMPANION_LIMITS.connectMs;
      const request = yield* trusted(
        signPayload("connect", keys.sign, { sid, requestNonce, counter, expires }),
      );
      const answer = yield* Deferred.make<A, AttemptEnded>();
      open = {
        counter,
        requestNonce,
        adopt: (credentials) => Deferred.doneUnsafe(answer, Effect.succeed(adopt(credentials))),
        refuse: (ending) => Deferred.doneUnsafe(answer, Effect.fail(fail(ending))),
      };
      yield* send({ type: "connect", request });
      return yield* Deferred.await(answer).pipe(
        Effect.timeoutOrElse({
          duration: COMPANION_LIMITS.connectMs,
          orElse: () => fail(offline("expired")),
        }),
        Effect.ensuring(
          Effect.sync(() => {
            open = null;
          }),
        ),
      );
    }),
    release: send({ type: "release" }).pipe(Effect.ignore),
  } satisfies CompanionLink;
});
