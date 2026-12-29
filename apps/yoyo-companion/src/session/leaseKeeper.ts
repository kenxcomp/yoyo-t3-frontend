import { COMPANION_LIMITS, type UnavailableReason } from "@t3tools/yoyo-link/companion";
import {
  type PairingKey,
  randomNonce,
  sealCredentials,
  signPayload,
} from "@t3tools/yoyo-link/pairing";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";

import type { BridgeConnection, BridgeControl } from "../BridgeControl.ts";
import { BridgeUnavailable } from "../BridgeStarter.ts";
import type { DesktopFrontend } from "../DesktopFrontend.ts";
import { logEvent } from "../log.ts";
import type {
  ConnectAttempt,
  HeldLease,
  Pairing,
  Pairings,
  PairedSocket,
  SentTick,
} from "./pairings.ts";

export interface LeaseKeeper {
  /** One attempt from the frontend check to the delivery. It ends without an answer when superseded. */
  readonly connect: (
    pairing: Pairing,
    socket: PairedSocket,
    attempt: ConnectAttempt,
  ) => Effect.Effect<void>;
  readonly renew: (pairing: Pairing, socket: PairedSocket, tick: SentTick) => Effect.Effect<void>;
  /** Sends changed contexts to the bridge while the socket has a lease. */
  readonly shareContexts: (pairing: Pairing, socket: PairedSocket) => Effect.Effect<void>;
  /** Revokes what the socket still holds when its turn in the queue comes. */
  readonly revoke: (pairing: Pairing, socket: PairedSocket) => Effect.Effect<void>;
}

/** `socket` still speaks for the pairing. */
const isActive = (pairing: Pairing, socket: PairedSocket) =>
  !pairing.ended && pairing.active === socket && socket.isOpen();

const isCurrent = (pairing: Pairing, socket: PairedSocket, attempt: ConnectAttempt) =>
  isActive(pairing, socket) && socket.attempt === attempt;

const hasLease = (pairing: Pairing, held: HeldLease) =>
  pairing.held === held && isCurrent(pairing, held.socket, held.attempt);

export const makeLeaseKeeper = (services: {
  readonly key: PairingKey;
  readonly bridge: BridgeControl["Service"];
  readonly frontend: DesktopFrontend["Service"];
  readonly pairings: Pairings;
  /** Runs an effect that outlives its socket, until the companion ends. */
  readonly fork: (effect: Effect.Effect<void>) => void;
}): LeaseKeeper => {
  const { bridge, frontend, key, pairings } = services;

  /** Null if T3 still runs the frontend that the user approved. */
  const frontendProblem = Effect.fnUntraced(function* (pairing: Pairing) {
    const selected = yield* Effect.result(frontend.read);
    if (Result.isFailure(selected)) {
      return selected.failure.reason === "not_configured"
        ? ("frontend_not_configured" as const)
        : ("frontend_changed" as const);
    }
    const { digest, t3Home } = selected.success;
    return pairing.selection?.digest === digest && pairing.selection.t3Home === t3Home
      ? null
      : ("frontend_changed" as const);
  });

  const revokeLease = (held: Pick<HeldLease, "bridge" | "lease">) =>
    // An unreachable bridge ends the lease by itself.
    bridge.revokeLease(held.bridge, held.lease).pipe(Effect.ignore);

  const refuse = Effect.fnUntraced(function* (
    pairing: Pairing,
    socket: PairedSocket,
    attempt: ConnectAttempt,
    reason: UnavailableReason,
  ) {
    if (!isCurrent(pairing, socket, attempt)) return;
    yield* logEvent("connect_failed", reason);
    if (reason === "frontend_changed") pairings.end(pairing);
    socket.send({ type: "unavailable", counter: attempt.counter, reason });
    if (reason === "frontend_changed") socket.close();
  });

  /**
   * Waits for its turn and for the bridge. When the caller goes away, it leaves the line. A request
   * that the bridge already has keeps its turn, so it does not finish after a newer one.
   * After a timeout the bridge can still finish late and list a thread under its old checkout. It
   * never reports that end, so the renderer compares the listed checkout as well.
   */
  const register = (pairing: Pairing, socket: PairedSocket, connection: BridgeConnection) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const place = yield* Scope.make();
        const leave = Scope.close(place, Exit.void);
        yield* restore(pairing.contextQueue.takeScoped(1).pipe(Scope.provide(place))).pipe(
          Effect.onError(() => leave),
        );
        const answer = yield* Deferred.make<void, BridgeUnavailable>();
        const turn = Effect.gen(function* () {
          if (!isActive(pairing, socket)) return;
          const { sent } = socket;
          const missing = yield* bridge.registerContexts(connection, sent.contexts);
          socket.registered = sent;
          if (sent.count === 0 || !isActive(pairing, socket)) return;
          socket.send({ type: "registered", count: sent.count, missing });
        });
        services.fork(
          turn.pipe(
            Effect.ensuring(leave),
            Effect.exit,
            Effect.flatMap((exit) => Deferred.done(answer, exit)),
            Effect.asVoid,
          ),
        );
        yield* restore(Deferred.await(answer));
      }),
    );

  /** Everything before the lease. It can take long, and an interruption leaves no lease behind. */
  const prepare = Effect.fnUntraced(function* (pairing: Pairing, socket: PairedSocket) {
    const problem = yield* frontendProblem(pairing);
    if (problem !== null) return yield* new BridgeUnavailable({ reason: problem });
    const connection = yield* bridge.connect;
    yield* register(pairing, socket, connection);
    return connection;
  });

  const sendTick = Effect.fnUntraced(function* (pairing: Pairing, held: HeldLease) {
    const { socket } = held;
    const counter = socket.tickCount + 1;
    const nonce = yield* randomNonce;
    const tick = yield* signPayload("tick", key, { sid: socket.sid, counter, nonce });
    const sentAt = yield* Clock.currentTimeMillis;
    if (!hasLease(pairing, held)) return;
    socket.tickCount = counter;
    socket.openTick = { counter, nonce, sentAt };
    socket.send({ type: "tick", tick });
  });

  const tickWhileHeld = Effect.fnUntraced(function* (pairing: Pairing, held: HeldLease) {
    while (true) {
      yield* Effect.sleep(COMPANION_LIMITS.tickMs);
      if (!hasLease(pairing, held)) return;
      yield* sendTick(pairing, held).pipe(Effect.ignore);
    }
  });

  const registerNewest = Effect.fnUntraced(function* (pairing: Pairing, socket: PairedSocket) {
    while (socket.registered !== socket.sent) {
      const { held } = pairing;
      if (held === null || held.socket !== socket || !hasLease(pairing, held)) return;
      const registered = yield* Effect.result(register(pairing, socket, held.bridge));
      // The next renewal tries again.
      if (Result.isFailure(registered)) return;
    }
  });

  const shareContexts: LeaseKeeper["shareContexts"] = Effect.fn("LeaseKeeper.shareContexts")((
    pairing,
    socket,
  ) => {
    // The running round picks up newer contexts by itself, so one is always enough.
    if (socket.registering) return Effect.void;
    socket.registering = true;
    return registerNewest(pairing, socket).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          socket.registering = false;
        }),
      ),
    );
  });

  /** One turn in the queue. The lease of an attempt that is over is revoked before the turn ends. */
  const issueAndDeliver = Effect.fnUntraced(function* (
    pairing: Pairing,
    socket: PairedSocket,
    attempt: ConnectAttempt,
    connection: BridgeConnection,
  ) {
    if (!isCurrent(pairing, socket, attempt)) return;
    const isExpired = Effect.map(Clock.currentTimeMillis, (now) => now >= attempt.expires);
    if (yield* isExpired) return yield* refuse(pairing, socket, attempt, "expired");
    const issued = yield* Effect.result(
      bridge.issueLease(connection, {
        consumerId: pairing.keys.signThumbprint,
        frontendDigest: pairing.selection?.digest ?? "",
      }),
    );
    if (Result.isFailure(issued)) {
      return yield* refuse(pairing, socket, attempt, issued.failure.reason);
    }
    const held: HeldLease = { socket, attempt, bridge: connection, lease: issued.success };
    pairing.held = held;
    const token = yield* sealCredentials({
      payload: {
        sid: socket.sid,
        requestNonce: attempt.requestNonce,
        audience: pairing.keys.signThumbprint,
        expires: (yield* Clock.currentTimeMillis) + COMPANION_LIMITS.credentialsMs,
        address: "127.0.0.1",
        port: connection.service.port,
        service: connection.service,
        bearer: Redacted.value(connection.bearer),
        lease: Redacted.value(held.lease),
      },
      signer: key,
      recipient: pairing.keys.encryptKey,
    }).pipe(Effect.option);
    const expired = yield* isExpired;
    if (!expired && Option.isSome(token) && isCurrent(pairing, socket, attempt)) {
      // The first pause has begun when the renderer reads its credentials.
      services.fork(tickWhileHeld(pairing, held));
      socket.send({ type: "credentials", token: token.value });
      return yield* logEvent("lease_issued");
    }
    pairing.held = null;
    yield* revokeLease(held);
    // Without a usable key nothing can ever be delivered to this renderer.
    if (Option.isNone(token)) return socket.close();
    yield* refuse(pairing, socket, attempt, "expired");
  });

  const connect: LeaseKeeper["connect"] = Effect.fn("LeaseKeeper.connect")(
    function* (pairing, socket, attempt) {
      const now = yield* Clock.currentTimeMillis;
      if (now >= attempt.expires) return yield* refuse(pairing, socket, attempt, "expired");
      const prepared = yield* prepare(pairing, socket).pipe(
        Effect.timeoutOrElse({
          duration: attempt.expires - now,
          orElse: () => Effect.fail(new BridgeUnavailable({ reason: "expired" })),
        }),
        Effect.result,
      );
      if (Result.isFailure(prepared)) {
        return yield* refuse(pairing, socket, attempt, prepared.failure.reason);
      }
      yield* pairing.leaseQueue.withPermit(
        Effect.uninterruptible(issueAndDeliver(pairing, socket, attempt, prepared.success)),
      );
      yield* shareContexts(pairing, socket);
    },
  );

  const endLease = Effect.fnUntraced(function* (
    pairing: Pairing,
    socket: PairedSocket,
    reason: "renewal_failed" | "frontend_changed",
  ) {
    if (reason === "frontend_changed") pairings.end(pairing);
    else pairing.held = null;
    socket.send({ type: "lease_ended", reason });
    if (reason === "frontend_changed") socket.close();
    yield* logEvent("lease_ended", reason);
  });

  const renewInTurn = Effect.fnUntraced(function* (
    pairing: Pairing,
    socket: PairedSocket,
    tick: SentTick,
  ) {
    const { held } = pairing;
    if (held === null || held.socket !== socket || !hasLease(pairing, held)) return;
    const problem = yield* frontendProblem(pairing);
    const age = (yield* Clock.currentTimeMillis) - tick.sentAt;
    if (!hasLease(pairing, held)) return;
    if (problem !== null) return yield* endLease(pairing, socket, "frontend_changed");
    // A clock that went backwards proves nothing about the age.
    if (age < 0 || age > COMPANION_LIMITS.tickAnswerMs) return;
    const renewed = yield* Effect.result(bridge.renewLease(held.bridge, held.lease));
    if (Result.isFailure(renewed) && hasLease(pairing, held)) {
      yield* endLease(pairing, socket, "renewal_failed");
    }
  });

  return {
    connect,
    renew: Effect.fn("LeaseKeeper.renew")((pairing, socket, tick) =>
      pairing.leaseQueue
        .withPermit(Effect.uninterruptible(renewInTurn(pairing, socket, tick)))
        .pipe(Effect.andThen(shareContexts(pairing, socket))),
    ),
    shareContexts,
    revoke: Effect.fn("LeaseKeeper.revoke")((pairing, socket) =>
      pairing.leaseQueue.withPermit(
        Effect.suspend(() => {
          const { held } = pairing;
          if (held?.socket !== socket) return Effect.void;
          pairing.held = null;
          return revokeLease(held);
        }),
      ),
    ),
  };
};
