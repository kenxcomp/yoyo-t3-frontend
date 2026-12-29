import {
  COMPANION_LIMITS,
  type CompanionLocale,
  type CompanionMessage,
  type PublicKeyJwk,
  type RefusalReason,
  type YoyoContexts,
} from "@t3tools/yoyo-link/companion";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";

import type { ApprovalDialog } from "../ApprovalDialog.ts";
import type { BridgeConnection } from "../BridgeControl.ts";
import type { DesktopFrontend, FrontendSelection } from "../DesktopFrontend.ts";

/** One signed `connect`. The object itself is the identity that the ownership checks compare. */
export interface ConnectAttempt {
  readonly counter: number;
  readonly requestNonce: string;
  readonly expires: number;
}

export interface SentTick {
  readonly counter: number;
  readonly nonce: string;
  readonly sentAt: number;
}

/** The contexts of one message. The object itself tells it from every other one. */
export interface SentContexts {
  readonly contexts: YoyoContexts;
  /** The number of this message among those of its socket, 0 before the first one. */
  readonly count: number;
}

/** What the lease keeper needs of one paired socket. */
export interface PairedSocket {
  sid: string;
  readonly send: (message: CompanionMessage) => void;
  readonly close: () => void;
  readonly isOpen: () => boolean;
  sent: SentContexts;
  /** Those of the last registration that has worked. */
  registered: SentContexts | null;
  registering: boolean;
  attempt: ConnectAttempt | null;
  tickCount: number;
  /** The newest tick, until it is answered. */
  openTick: SentTick | null;
}

export interface HeldLease {
  readonly socket: PairedSocket;
  readonly attempt: ConnectAttempt;
  readonly bridge: BridgeConnection;
  readonly lease: Redacted.Redacted<string>;
}

export interface RendererKeys {
  readonly signKey: PublicKeyJwk;
  readonly encryptKey: PublicKeyJwk;
  readonly signThumbprint: string;
  readonly encryptThumbprint: string;
}

/** The approval of one renderer. It exists only in memory. */
export interface Pairing {
  readonly keys: RendererKeys;
  /** The frontend that was selected when the dialog opened. Null if there was none. */
  readonly selection: FrontendSelection | null;
  /** All lease calls of this renderer, one after another in the order of their arrival. */
  readonly leaseQueue: Semaphore.Semaphore;
  /** All context registrations of this renderer. The bridge keeps what it finishes last. */
  readonly contextQueue: Semaphore.Semaphore;
  active: PairedSocket | null;
  held: HeldLease | null;
  ended: boolean;
}

export interface Pairings {
  readonly find: (keys: RendererKeys) => Pairing | null;
  /** Asks the user. Interrupting it dismisses the dialog or leaves the line. */
  readonly approve: (input: {
    readonly keys: RendererKeys;
    readonly code: string;
    readonly locale: CompanionLocale;
    readonly isOpen: () => boolean;
    readonly onStep: (step: "queued" | "waiting") => void;
  }) => Effect.Effect<Pairing | RefusalReason>;
  /** Ends the pairing at once. The caller cleans up afterwards. */
  readonly end: (pairing: Pairing) => void;
}

export const makePairings = (services: {
  readonly dialog: ApprovalDialog["Service"];
  readonly frontend: DesktopFrontend["Service"];
}): Pairings => {
  const known = new Map<string, Pairing>();
  const oneDialog = Semaphore.makeUnsafe(1);
  let inLine = 0;

  const end = (pairing: Pairing) => {
    pairing.ended = true;
    if (known.get(pairing.keys.signThumbprint) === pairing) {
      known.delete(pairing.keys.signThumbprint);
    }
  };

  const approve: Pairings["approve"] = Effect.fn("Pairings.approve")(function* (input) {
    const ask = Effect.gen(function* () {
      if (known.size >= COMPANION_LIMITS.pairings) return "capacity" as const;
      input.onStep("waiting");
      const selection = yield* services.frontend.read.pipe(Effect.orElseSucceed(() => null));
      const answer = yield* services.dialog.ask({ code: input.code, locale: input.locale }).pipe(
        Effect.timeoutOrElse({
          duration: COMPANION_LIMITS.approvalMs,
          orElse: () => Effect.succeed("timed_out" as const),
        }),
        Effect.orElseSucceed(() => "dialog_failed" as const),
      );
      if (answer !== "allowed") return answer;
      // The user can answer in the moment in which the asking window goes away.
      if (!input.isOpen()) return "declined" as const;
      const replaced = known.get(input.keys.signThumbprint);
      if (replaced !== undefined) {
        end(replaced);
        replaced.active?.close();
      }
      const pairing: Pairing = {
        keys: input.keys,
        selection,
        leaseQueue: Semaphore.makeUnsafe(1),
        contextQueue: Semaphore.makeUnsafe(1),
        active: null,
        held: null,
        ended: false,
      };
      known.set(input.keys.signThumbprint, pairing);
      return pairing;
    });
    if (known.size >= COMPANION_LIMITS.pairings) return "capacity" as const;
    if (inLine > 0) input.onStep("queued");
    inLine += 1;
    return yield* oneDialog.withPermit(ask).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          inLine -= 1;
        }),
      ),
    );
  });

  return {
    find: (keys) => {
      const pairing = known.get(keys.signThumbprint);
      return pairing?.keys.encryptThumbprint === keys.encryptThumbprint ? pairing : null;
    },
    approve,
    end,
  };
};
