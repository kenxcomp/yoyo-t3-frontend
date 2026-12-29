import type { BridgeService } from "@t3tools/yoyo-link/bridge";
import type { CompanionMessage, YoyoContexts } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { BridgeStarter, BridgeUnavailable } from "./BridgeStarter.ts";
import { checkoutPlaces } from "./checkoutPlace.ts";
import { CompanionConfig } from "./CompanionConfig.ts";
import { CompanionHost } from "./CompanionHost.ts";
import { contextRegisterLine } from "./contextRequest.ts";
import {
  callControlSocket,
  type ControlRefusedError,
  type ControlSocketError,
} from "./controlSocket.ts";
import { discoverBridge } from "./discovery.ts";

/** One checked bridge instance. A lease belongs to the instance that issued it. */
export interface BridgeConnection {
  readonly service: BridgeService;
  readonly bearer: Redacted.Redacted<string>;
  readonly controlSocket: string;
}

/** What became of the conversations of one registration. */
type RegisteredContexts = Pick<
  Extract<CompanionMessage, { readonly type: "registered" }>,
  "missing" | "places"
>;

export class BridgeControl extends Context.Service<
  BridgeControl,
  {
    /** Starts the bridge if needed and checks its discovery record. One start runs at a time. */
    readonly connect: Effect.Effect<BridgeConnection, BridgeUnavailable>;
    readonly registerContexts: (
      connection: BridgeConnection,
      contexts: YoyoContexts,
    ) => Effect.Effect<RegisteredContexts, BridgeUnavailable>;
    readonly issueLease: (
      connection: BridgeConnection,
      input: { readonly consumerId: string; readonly frontendDigest: string },
    ) => Effect.Effect<Redacted.Redacted<string>, BridgeUnavailable>;
    readonly renewLease: (
      connection: BridgeConnection,
      lease: Redacted.Redacted<string>,
    ) => Effect.Effect<void, BridgeUnavailable>;
    readonly revokeLease: (
      connection: BridgeConnection,
      lease: Redacted.Redacted<string>,
    ) => Effect.Effect<void, BridgeUnavailable>;
  }
>()("@t3tools/yoyo-companion/BridgeControl") {}

const Accepted = Schema.Struct({ ok: Schema.Literal(true) });
const Registered = Schema.Struct({
  ok: Schema.Literal(true),
  /** A row without a thread is about a project. */
  skipped: Schema.Array(
    Schema.Struct({
      projectId: Schema.NullOr(Schema.String),
      threadId: Schema.NullOr(Schema.String),
      reason: Schema.String,
    }),
  ),
});
const Issued = Schema.Struct({ ok: Schema.Literal(true), lease: Schema.NonEmptyString });

const REFUSALS: Partial<Record<string, BridgeUnavailable["reason"]>> = {
  capacity: "capacity",
  busy: "bridge_busy",
  frontend_changed: "frontend_changed",
  frontend_not_configured: "frontend_not_configured",
};
/** Refusals of `context.register` that say nothing about the contexts. */
const NOT_ABOUT_CONTEXTS = new Set(["capacity", "busy", "draining", "internal"]);

const toUnavailable = (error: ControlRefusedError | ControlSocketError) =>
  new BridgeUnavailable({
    reason:
      (error._tag === "ControlRefusedError" ? REFUSALS[error.code] : undefined) ?? "bridge_failed",
    cause: error,
  });

/** Leases go through here, so a line never becomes part of an error or a span. */
const requestLine = (request: Record<string, string | number>) =>
  JSON.stringify({ version: 1, ...request });

const make = Effect.gen(function* () {
  const starter = yield* BridgeStarter;
  const config = yield* CompanionConfig;
  const host = yield* CompanionHost;
  const fileSystem = yield* FileSystem.FileSystem;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const oneStart = yield* Semaphore.make(1);

  const discover = Effect.fnUntraced(function* (started: BridgeService) {
    const t3Home = yield* fileSystem
      .realPath(config.t3Home)
      .pipe(
        Effect.mapError((cause) => new BridgeUnavailable({ reason: "discovery_invalid", cause })),
      );
    return yield* discoverBridge({ host, t3Home, started });
  }, Effect.provideContext(services));
  const start = oneStart.withPermit(starter.start);
  const connect = Effect.fn("BridgeControl.connect")(function* () {
    // The service can end between `start` and the checks, so failed checks get one more start.
    const first = yield* discover(yield* start).pipe(Effect.option);
    if (first._tag === "Some") return first.value;
    return yield* discover(yield* start);
  });

  const registerContexts = Effect.fn("BridgeControl.registerContexts")(function* (
    connection: BridgeConnection,
    contexts: YoyoContexts,
  ) {
    const { line, dropped } = contextRegisterLine(contexts);
    const { skipped } = yield* callControlSocket({
      socketPath: connection.controlSocket,
      line,
      reply: Registered,
      // The bridge runs Git for each row.
      timeout: "30 seconds",
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "ControlRefusedError" && !NOT_ABOUT_CONTEXTS.has(error.code)
          ? new BridgeUnavailable({ reason: "contexts_invalid", cause: error })
          : toUnavailable(error),
      ),
    );
    const lost = new Set([...dropped, ...skipped.map(({ threadId }) => threadId)]);
    const sent = new Set(contexts.threads.map(({ threadId }) => threadId));
    return {
      missing: [...sent].filter((threadId) => lost.has(threadId)),
      places: yield* checkoutPlaces(contexts.threads.filter(({ threadId }) => !lost.has(threadId))),
    };
  }, Effect.provideContext(services));

  const issueLease = Effect.fn("BridgeControl.issueLease")(function* (
    connection: BridgeConnection,
    input: { readonly consumerId: string; readonly frontendDigest: string },
  ) {
    const reply = yield* callControlSocket({
      socketPath: connection.controlSocket,
      line: requestLine({
        op: "lease.issue",
        instanceId: connection.service.instanceId,
        consumerId: input.consumerId,
        contractVersion: connection.service.contractVersion,
        frontendDigest: input.frontendDigest,
      }),
      reply: Issued,
      timeout: "5 seconds",
    }).pipe(Effect.mapError(toUnavailable));
    return Redacted.make(reply.lease, { label: "bridge lease" });
  });

  const changeLease = Effect.fnUntraced(function* (
    op: "lease.renew" | "lease.revoke",
    connection: BridgeConnection,
    lease: Redacted.Redacted<string>,
  ) {
    yield* callControlSocket({
      socketPath: connection.controlSocket,
      line: requestLine({
        op,
        instanceId: connection.service.instanceId,
        lease: Redacted.value(lease),
      }),
      reply: Accepted,
      timeout: "5 seconds",
    }).pipe(Effect.mapError(toUnavailable));
  });

  return BridgeControl.of({
    connect: connect(),
    registerContexts,
    issueLease,
    renewLease: Effect.fn("BridgeControl.renewLease")((connection, lease) =>
      changeLease("lease.renew", connection, lease),
    ),
    revokeLease: Effect.fn("BridgeControl.revokeLease")((connection, lease) =>
      changeLease("lease.revoke", connection, lease),
    ),
  });
});

export const layer: Layer.Layer<
  BridgeControl,
  never,
  BridgeStarter | CompanionConfig | CompanionHost | FileSystem.FileSystem | Path.Path
> = Layer.effect(BridgeControl, make);
