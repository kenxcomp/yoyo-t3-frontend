import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The only version of the Native UI Bridge contract that this frontend speaks. */
export const BRIDGE_CONTRACT_VERSION = 1;
export const BRIDGE_LEASE_HEADER = "X-Yoyo-Lease";
export const BRIDGE_LEASE_SECONDS = 45;
export const BRIDGE_BODY_LIMIT_BYTES = 256 * 1024;
export const BRIDGE_RUNS_LIMIT = 200;

const BridgeStatus = Schema.Literals([
  "ok",
  "empty",
  "missing",
  "busy",
  "damaged",
  "partial",
  "pending",
  "uncertain",
  "conflict",
  "error",
]);
export type BridgeStatus = typeof BridgeStatus.Type;

export const BridgeErrorCode = Schema.Literals([
  "bad_request",
  "invalid_request",
  "invalid_cursor",
  "unauthorized",
  "lease_required",
  "host_refused",
  "origin_refused",
  "preflight_refused",
  "unknown_route",
  "unknown_context",
  "unknown_target",
  "unknown_operation",
  "method_not_allowed",
  "too_large",
  "unsupported_media_type",
  "state_changed",
  "scope_changed",
  "dispatcher_context",
  "instance_changed",
  "consumer_mismatch",
  "operation_conflict",
  "operation_expired",
  "confirmation_required",
  "confirmation_invalid",
  "lease_revoked",
  "facts_missing",
  "facts_expired",
  "chat_only",
  "integration_unproven",
  "owner_refused",
  "records_damaged",
  "contract_unsupported",
  "busy",
  "capacity",
  "draining",
  "internal",
]);
export type BridgeErrorCode = typeof BridgeErrorCode.Type;

/** Extra fields are ignored. A refusal of the first checks has no `instanceId`. */
export const BridgeEnvelope = Schema.Struct({
  version: Schema.Literal(BRIDGE_CONTRACT_VERSION),
  instanceId: Schema.optional(Schema.String),
  status: BridgeStatus,
  revision: Schema.NullOr(Schema.String),
  data: Schema.Json,
  nextCursor: Schema.NullOr(Schema.String),
  error: Schema.optional(Schema.Struct({ code: BridgeErrorCode, message: Schema.String })),
});
export type BridgeEnvelope = typeof BridgeEnvelope.Type;

export class BridgeDecodeError extends Schema.TaggedError<BridgeDecodeError>()(
  "BridgeDecodeError",
  { part: Schema.Literals(["envelope", "data"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return `The bridge sent an unreadable ${this.part}.`;
  }
}

const decodeEnvelopeText = Schema.decodeUnknownEffect(Schema.fromJsonString(BridgeEnvelope));

export const decodeBridgeEnvelope = (text: string) =>
  decodeEnvelopeText(text).pipe(
    Effect.mapError((cause) => new BridgeDecodeError({ part: "envelope", cause })),
  );

export const decodeBridgeData = <A, I>(
  schema: Schema.Codec<A, I>,
  envelope: BridgeEnvelope,
): Effect.Effect<A, BridgeDecodeError> =>
  Schema.decodeUnknownEffect(schema)(envelope.data).pipe(
    Effect.mapError((cause) => new BridgeDecodeError({ part: "data", cause })),
  );

export const BridgeService = Schema.Struct({
  instanceId: Schema.String,
  contractVersion: Schema.Int,
  source: Schema.String,
  pid: Schema.Int,
  address: Schema.String,
  port: Schema.Int,
  startedAt: Schema.Json,
});
export type BridgeService = typeof BridgeService.Type;

export const BridgeCapability = Schema.Struct({
  mode: Schema.Literals(["embedded", "fallback"]),
  reason: Schema.String,
  contractVersion: Schema.Int,
});
export type BridgeCapability = typeof BridgeCapability.Type;

export const BridgeHealth = Schema.Struct({
  service: BridgeService,
  capability: BridgeCapability,
});
export type BridgeHealth = typeof BridgeHealth.Type;

export const BridgeConsumer = Schema.Struct({
  helloExpiresInSeconds: Schema.Number,
  capability: BridgeCapability,
});
export type BridgeConsumer = typeof BridgeConsumer.Type;

export const BridgeCheckout = Schema.Struct({
  checkoutId: Schema.String,
  name: Schema.String,
  branch: Schema.NullOr(Schema.String),
  projects: Schema.Array(
    Schema.Struct({ projectId: Schema.String, title: Schema.NullOr(Schema.String) }),
  ),
  threads: Schema.Array(Schema.String),
});
export type BridgeCheckout = typeof BridgeCheckout.Type;

export const BridgeContexts = Schema.Struct({
  repositories: Schema.Array(
    Schema.Struct({
      repositoryId: Schema.String,
      name: Schema.String,
      status: Schema.Literals(["ok", "missing"]),
      checkouts: Schema.Array(BridgeCheckout),
    }),
  ),
});
export type BridgeContexts = typeof BridgeContexts.Type;

/** Only the part that decides about the first use. The hub module reads the rest. */
export const BridgeHubRegistration = Schema.Struct({
  registration: Schema.Struct({
    status: Schema.Literals(["never", "active", "retired"]),
    threadId: Schema.NullOr(Schema.String),
    link: Schema.NullOr(Schema.String),
  }),
});
export type BridgeHubRegistration = typeof BridgeHubRegistration.Type;

export const BridgeInstruction = Schema.Struct({
  instruction: Schema.Struct({
    kind: Schema.Literals(["compose", "openThread", "newThread"]),
    threadId: Schema.NullOr(Schema.String),
    link: Schema.NullOr(Schema.String),
    text: Schema.NullOr(Schema.String),
  }),
});
export type BridgeInstruction = typeof BridgeInstruction.Type;

export const BridgeOperation = Schema.Struct({
  operation: Schema.Struct({
    operationId: Schema.String,
    module: Schema.String,
    action: Schema.String,
    state: Schema.Literals([
      "completed",
      "pending",
      "refused",
      "failed",
      "interrupted",
      "uncertain",
    ]),
    result: Schema.Json,
    error: Schema.NullOr(Schema.Struct({ code: Schema.String, message: Schema.String })),
  }),
});
export type BridgeOperation = typeof BridgeOperation.Type;

const BridgeFactsExpiry = Schema.NullOr(Schema.Struct({ expiresInSeconds: Schema.Number }));
export const BridgeFactsAccepted = Schema.Struct({
  catalog: BridgeFactsExpiry,
  runs: BridgeFactsExpiry,
});
export type BridgeFactsAccepted = typeof BridgeFactsAccepted.Type;

/** The part of an `orchestrator_capabilities` result that the bridge reads. */
export const BridgeCatalog = Schema.Struct({
  providers: Schema.Array(
    Schema.Struct({
      providerInstanceId: Schema.String,
      displayName: Schema.NullOr(Schema.String),
      canRunChildTask: Schema.Boolean,
      canRunCrossProviderChildTask: Schema.Boolean,
      models: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          label: Schema.optional(Schema.String),
          options: Schema.optional(
            Schema.Array(
              Schema.Struct({
                id: Schema.String,
                values: Schema.Array(Schema.Union([Schema.String, Schema.Boolean])),
                default: Schema.optional(Schema.Union([Schema.String, Schema.Boolean])),
              }),
            ),
          ),
        }),
      ),
    }),
  ),
});
export type BridgeCatalog = typeof BridgeCatalog.Type;

/** One entry of `recentRuns` of a `t3_thread_read` result. */
export const BridgeRun = Schema.Struct({
  runId: Schema.String,
  ordinal: Schema.Int,
  status: Schema.String,
  providerInstanceId: Schema.String,
  model: Schema.String,
  executedModel: Schema.optional(Schema.String),
});
export type BridgeRun = typeof BridgeRun.Type;
