import * as Schema from "effect/Schema";

import { BridgeService } from "./bridge.ts";

export const COMPANION_VERSION = 1;
export const COMPANION_SUBPROTOCOL = "yoyo-companion.v1";
export const COMPANION_PATH = "/v1/session";
export const COMPANION_ORIGINS = ["t3code://app", "t3code-dev://app"] as const;

/** Written by the companion into the configured frontend folder. */
export const ENDPOINT_FILE_NAME = "yoyo-companion.json";
/** Written by the build at the root of the frontend folder. */
export const FRONTEND_MARKER_FILE_NAME = "yoyo-frontend.json";
export const FRONTEND_APP_ID = "yoyo-t3-frontend";

export const COMPANION_LIMITS = {
  sockets: 16,
  pairings: 64,
  contextsMessageBytes: 1024 * 1024,
  messageBytes: 16 * 1024,
  projects: 200,
  threads: 200,
  unprovenSocketMs: 10_000,
  approvalMs: 60_000,
  connectMs: 60_000,
  credentialsMs: 30_000,
  tickMs: 15_000,
  tickAnswerMs: 30_000,
} as const;

const Base64Url = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]+$/u));
/** 32 bytes: a P-256 coordinate or a SHA-256 thumbprint. */
const Bytes32 = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/u));
const Nonce = Base64Url.check(Schema.isMinLength(22), Schema.isMaxLength(64));
const Counter = Schema.Int.check(Schema.isGreaterThan(0));
const EpochMs = Schema.Int.check(Schema.isGreaterThan(0));
const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }));
const Compact = Schema.String.check(Schema.isMaxLength(12 * 1024));

export const PublicKeyJwk = Schema.Struct({
  kty: Schema.Literal("EC"),
  crv: Schema.Literal("P-256"),
  x: Bytes32,
  y: Bytes32,
});
export type PublicKeyJwk = typeof PublicKeyJwk.Type;

/**
 * What this version of the companion can do for the page. It rises only if the page needs something
 * that an older installed companion does not have.
 */
export const HELPER_REVISION = 1;

export const EndpointFile = Schema.Struct({
  schema: Schema.Literal(1),
  port: Port,
  publicKey: PublicKeyJwk,
  /** Missing in the file of a companion that was installed by hand, which counts as 0. */
  helper: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type EndpointFile = typeof EndpointFile.Type;

export const FrontendMarker = Schema.Struct({ appId: Schema.String });

export const CompanionLocale = Schema.Literals(["en", "zh-CN"]);
export type CompanionLocale = typeof CompanionLocale.Type;

/** The bridge refuses the whole request if one row has a blank or a control character here. */
const PlainText = Schema.String.check(Schema.isPattern(/^(?=.*\S)[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+$/u));
const ContextId = PlainText.check(Schema.isMaxLength(200));
const ContextPath = PlainText.check(Schema.isMaxLength(4096));

export const ContextProject = Schema.Struct({
  id: ContextId,
  title: Schema.String.check(Schema.isMaxLength(1000)),
  workspaceRoot: ContextPath,
  archivedAt: Schema.NullOr(Schema.String),
  deletedAt: Schema.NullOr(Schema.String),
});
export type ContextProject = typeof ContextProject.Type;

export const ContextThread = Schema.Struct({
  threadId: ContextId,
  projectId: Schema.NullOr(ContextId),
  checkout: ContextPath,
});
export type ContextThread = typeof ContextThread.Type;

/** Both lists go from least to most recently used, because the bridge drops the first rows. */
export const YoyoContexts = Schema.Struct({
  projects: Schema.Array(ContextProject).check(Schema.isMaxLength(COMPANION_LIMITS.projects)),
  threads: Schema.Array(ContextThread).check(Schema.isMaxLength(COMPANION_LIMITS.threads)),
});
export type YoyoContexts = typeof YoyoContexts.Type;

/**
 * How the bridge names a checkout. With these limits the places of all conversations stay below
 * what one message may have.
 */
const CheckoutName = PlainText.check(Schema.isMaxLength(255));
export const CheckoutNames = Schema.Struct({
  repository: CheckoutName,
  /** The last part of its real top folder. */
  checkout: CheckoutName,
});
export type CheckoutNames = typeof CheckoutNames.Type;
export const isCheckoutNames = Schema.is(CheckoutNames);

export const RendererMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("open"),
    version: Schema.Literal(COMPANION_VERSION),
    locale: CompanionLocale,
    signKey: PublicKeyJwk,
    encryptKey: PublicKeyJwk,
    /** Set when nobody asked for a dialog. An unknown pairing is then refused instead. */
    resumeOnly: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("prove"), proof: Compact }),
  Schema.Struct({ type: Schema.Literal("contexts"), contexts: YoyoContexts }),
  Schema.Struct({ type: Schema.Literal("connect"), request: Compact }),
  Schema.Struct({ type: Schema.Literal("alive"), answer: Compact }),
  Schema.Struct({ type: Schema.Literal("release") }),
]);
export type RendererMessage = typeof RendererMessage.Type;

export const RefusalReason = Schema.Literals([
  "declined",
  "timed_out",
  "capacity",
  "dialog_failed",
  "not_paired",
]);
export type RefusalReason = typeof RefusalReason.Type;

export const UnavailableReason = Schema.Literals([
  "bridge_missing",
  "bridge_failed",
  "bridge_busy",
  "discovery_invalid",
  "frontend_changed",
  "frontend_not_configured",
  "capacity",
  "contexts_invalid",
  "expired",
]);
export type UnavailableReason = typeof UnavailableReason.Type;

export const LeaseEndReason = Schema.Literals(["renewal_failed", "frontend_changed"]);
export type LeaseEndReason = typeof LeaseEndReason.Type;

export const CompanionMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("challenge"), challenge: Compact }),
  Schema.Struct({
    type: Schema.Literal("approval"),
    /** `queued` while the dialog of another window is open. */
    state: Schema.Literals(["queued", "waiting"]),
  }),
  Schema.Struct({ type: Schema.Literal("paired"), consumerId: Bytes32 }),
  Schema.Struct({ type: Schema.Literal("refused"), reason: RefusalReason }),
  /** The bridge has the contexts. Without this message nothing says that it does. */
  Schema.Struct({
    type: Schema.Literal("registered"),
    /** How many `contexts` messages of this socket had arrived when these contexts did. */
    count: Counter,
    /** Those of its conversations that the bridge does not have. */
    missing: Schema.Array(ContextId).check(Schema.isMaxLength(COMPANION_LIMITS.threads)),
    /**
     * In which checkout the folders of the other ones really are, a folder once for all of its
     * conversations. One whose checkout can't be told is left out.
     */
    places: Schema.Array(
      Schema.Struct({
        ...CheckoutNames.fields,
        threads: Schema.Array(ContextId).check(Schema.isMaxLength(COMPANION_LIMITS.threads)),
      }),
    ).check(Schema.isMaxLength(COMPANION_LIMITS.threads)),
  }),
  Schema.Struct({ type: Schema.Literal("credentials"), token: Compact }),
  Schema.Struct({
    type: Schema.Literal("unavailable"),
    /** The attempt that it answers. An older one is ignored by the renderer. */
    counter: Counter,
    reason: UnavailableReason,
  }),
  Schema.Struct({ type: Schema.Literal("tick"), tick: Compact }),
  Schema.Struct({ type: Schema.Literal("lease_ended"), reason: LeaseEndReason }),
]);
export type CompanionMessage = typeof CompanionMessage.Type;

/** Closed objects: a message with an unknown field is invalid. */
const closed = { onExcessProperty: "error" } as const;
export const decodeRendererMessage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(RendererMessage),
  closed,
);
export const encodeRendererMessage = Schema.encodeSync(Schema.fromJsonString(RendererMessage));
export const decodeCompanionMessage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(CompanionMessage),
  closed,
);
export const encodeCompanionMessage = Schema.encodeSync(Schema.fromJsonString(CompanionMessage));

/** The payloads of the signed messages. `sid` binds each one to its socket. */
export const ChallengePayload = Schema.Struct({
  sid: Nonce,
  nonce: Nonce,
  signThumbprint: Bytes32,
  encryptThumbprint: Bytes32,
});
export const ProofPayload = Schema.Struct({
  sid: Nonce,
  nonce: Nonce,
  companionThumbprint: Bytes32,
});
export const ConnectPayload = Schema.Struct({
  sid: Nonce,
  requestNonce: Nonce,
  counter: Counter,
  expires: EpochMs,
});
export const TickPayload = Schema.Struct({ sid: Nonce, counter: Counter, nonce: Nonce });
export const CredentialsPayload = Schema.Struct({
  sid: Nonce,
  requestNonce: Nonce,
  /** Thumbprint of the signing key of the renderer that asked. */
  audience: Bytes32,
  expires: EpochMs,
  address: Schema.Literal("127.0.0.1"),
  port: Port,
  service: BridgeService,
  bearer: Schema.String.check(Schema.isMinLength(1)),
  lease: Schema.String.check(Schema.isMinLength(1)),
});
export type CredentialsPayload = typeof CredentialsPayload.Type;
