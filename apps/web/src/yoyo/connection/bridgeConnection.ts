import {
  BRIDGE_CONTRACT_VERSION,
  BRIDGE_LEASE_HEADER,
  type BridgeEnvelope,
  decodeBridgeData,
  decodeBridgeEnvelope,
} from "@t3tools/yoyo-link/bridge";
import type { CredentialsPayload } from "@t3tools/yoyo-link/companion";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";

import { connectionEnding, type Ending } from "./ending";
import { YoyoRequestError } from "./requestError";
import type { YoyoTransport } from "./transport";

export interface BridgeRequest {
  readonly method: "GET" | "POST";
  readonly path: `/v1/${string}`;
  /** The encoded body of a `POST`. */
  readonly body?: string;
  /**
   * For a request on which the bridge can work for long. Its end says nothing about the connection.
   * Without it a request that takes 15 seconds ends the connection.
   */
  readonly limit?: Duration.Input;
}

/** The access to one bridge instance through one lease. A new lease gets a new object. */
export interface BridgeConnection {
  readonly instanceId: string;
  readonly isHeld: () => boolean;
  /** Any readable envelope, also one with an error that says nothing about the connection. */
  readonly request: (request: BridgeRequest) => Effect.Effect<BridgeEnvelope, YoyoRequestError>;
  /** One page of data from a request that must succeed. */
  readonly read: <A, I>(
    request: BridgeRequest,
    data: Schema.Codec<A, I>,
  ) => Effect.Effect<{ readonly data: A; readonly nextCursor: string | null }, YoyoRequestError>;
  /** Forgets the bearer and the lease and ends all running requests, before it returns. */
  readonly drop: () => void;
}

/** A recorded operation has its own old error, which says nothing about this connection. */
const refusalOf = (envelope: BridgeEnvelope) => {
  const { data, error } = envelope;
  const isRecord = typeof data === "object" && data !== null && "operation" in data;
  return isRecord ? undefined : error?.code;
};

const failure = (reason: YoyoRequestError["reason"]) => new YoyoRequestError({ reason });

/** The only holder of the bearer and the lease. Nothing gives them out. */
export const makeBridgeConnection = (input: {
  readonly transport: Pick<YoyoTransport["Service"], "fetch">;
  readonly credentials: CredentialsPayload;
  /** Called after the drop, at most once. */
  readonly onLost: (ending: Ending) => void;
}): BridgeConnection => {
  const { transport, onLost } = input;
  const { instanceId } = input.credentials.service;
  const origin = `http://127.0.0.1:${input.credentials.port}`;
  let secrets: {
    readonly bearer: Redacted.Redacted<string>;
    readonly lease: Redacted.Redacted<string>;
  } | null = {
    bearer: Redacted.make(input.credentials.bearer),
    lease: Redacted.make(input.credentials.lease),
  };
  const running = new Set<AbortController>();

  const drop = () => {
    secrets = null;
    for (const controller of running) controller.abort();
  };
  const lose = (reason: YoyoRequestError["reason"]) => {
    const ending = connectionEnding(reason);
    if (secrets === null || ending === null) return;
    drop();
    onLost(ending);
  };

  const exchange = (request: BridgeRequest) =>
    Effect.callback<string, YoyoRequestError>((resume) => {
      if (secrets === null) {
        resume(Effect.fail(failure("not_connected")));
        return;
      }
      const headers: Record<string, string> = {
        Authorization: `Bearer ${Redacted.value(secrets.bearer)}`,
        [BRIDGE_LEASE_HEADER]: Redacted.value(secrets.lease),
      };
      if (request.body !== undefined) headers["Content-Type"] = "application/json";
      const controller = new AbortController();
      const settle = (result: Effect.Effect<string, YoyoRequestError>) => {
        running.delete(controller);
        resume(result);
      };
      controller.signal.addEventListener("abort", () =>
        settle(Effect.fail(failure("not_connected"))),
      );
      running.add(controller);
      const send = async () => {
        const response = await transport.fetch(`${origin}${request.path}`, {
          method: request.method,
          headers,
          ...(request.body === undefined ? {} : { body: request.body }),
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
        });
        return await response.text();
      };
      send().then(
        (text) => settle(Effect.succeed(text)),
        () => settle(Effect.fail(failure("network"))),
      );
      return Effect.sync(() => controller.abort());
    });

  const request: BridgeConnection["request"] = Effect.fnUntraced(
    function* (given) {
      const text = yield* exchange(given);
      const envelope = yield* decodeBridgeEnvelope(text).pipe(
        Effect.mapError(() => failure("invalid_response")),
      );
      if (secrets === null) return yield* failure("not_connected");
      if (envelope.instanceId !== undefined && envelope.instanceId !== instanceId) {
        return yield* failure("instance_changed");
      }
      const code = refusalOf(envelope);
      if (code !== undefined && connectionEnding(code) !== null) return yield* failure(code);
      return envelope;
    },
    (effect, { limit }) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: limit ?? "15 seconds",
          orElse: () => Effect.fail(failure("timed_out")),
        }),
        Effect.tapError(({ reason }) =>
          Effect.sync(() => {
            if (limit === undefined || reason !== "timed_out") lose(reason);
          }),
        ),
      ),
  );

  return {
    instanceId,
    isHeld: () => secrets !== null,
    request,
    read: Effect.fnUntraced(function* (given, data) {
      const envelope = yield* request(given);
      const code = refusalOf(envelope);
      if (code !== undefined) return yield* failure(code);
      const decoded = yield* decodeBridgeData(data, envelope).pipe(
        Effect.mapError(() => failure("invalid_response")),
      );
      return { data: decoded, nextCursor: envelope.nextCursor };
    }),
    drop,
  };
};

/** The body of a request to this instance. */
export const bridgeBody = (instanceId: string, fields: Record<string, string | object>): string =>
  JSON.stringify({ version: BRIDGE_CONTRACT_VERSION, instanceId, ...fields });
