import { BridgeService } from "@t3tools/yoyo-link/bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { BridgeUnavailable } from "./BridgeStarter.ts";
import type { CompanionHost } from "./CompanionHost.ts";
import { callControlSocket } from "./controlSocket.ts";
import { entryAt, isPrivateTo, readOwnFile } from "./files.ts";
import { sha256Hex } from "./sha256.ts";

const RECORD_LIMIT_BYTES = 1024 * 1024;
/** macOS cannot bind a longer socket path, so the bridge moves its socket then. */
const SOCKET_PATH_LIMIT_BYTES = 100;

const DiscoveryRecord = Schema.Struct({
  schema: Schema.Literal(1),
  contractVersion: Schema.Int,
  source: Schema.String,
  instanceId: Schema.String,
  pid: Schema.Int,
  address: Schema.Literal("127.0.0.1"),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  controlSocket: Schema.String,
  bearer: Schema.NonEmptyString,
});
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(DiscoveryRecord));

const StatusReply = Schema.Struct({
  ok: Schema.Literal(true),
  service: BridgeService,
  draining: Schema.Boolean,
});
const STATUS_LINE = JSON.stringify({ op: "status", version: 1 });

/** Decode errors can hold the bearer, so no cause goes along. */
const invalid = new BridgeUnavailable({ reason: "discovery_invalid" });

type BridgeHost = Pick<CompanionHost["Service"], "home" | "uid" | "shortSocketRoot">;

const isPrivateFolder = Effect.fnUntraced(function* (path: string, uid: number) {
  const info = yield* entryAt(path).pipe(Effect.orElseSucceed(() => null));
  return info?.type === "Directory" && isPrivateTo(info, uid);
});

export const isSameInstance = (
  left: Pick<BridgeService, "instanceId" | "source" | "pid" | "port">,
  right: Pick<BridgeService, "instanceId" | "source" | "pid" | "port">,
) =>
  left.instanceId === right.instanceId &&
  left.source === right.source &&
  left.pid === right.pid &&
  left.port === right.port;

/**
 * The record of the bridge that serves one T3 home. Null if there is none, or if anything about its
 * private folder, the file or the place of the socket is not as the bridge makes it.
 */
export const readBridgeRecord = Effect.fn("Discovery.readRecord")(function* (input: {
  readonly host: BridgeHost;
  /** Canonical path of the T3 home. */
  readonly t3Home: string;
}) {
  const path = yield* Path.Path;
  const { home, uid, shortSocketRoot } = input.host;
  const shortKey = sha256Hex(input.t3Home).slice(0, 16);
  const parent = path.join(home, ".config/t3-workflow/native-bridge");
  const folder = path.join(parent, shortKey);
  if (!(yield* isPrivateFolder(parent, uid)) || !(yield* isPrivateFolder(folder, uid))) return null;

  const text = yield* readOwnFile(path.join(folder, "discovery.json"), {
    maxBytes: RECORD_LIMIT_BYTES,
    privateTo: uid,
  }).pipe(Effect.orElseSucceed(() => null));
  const record = text === null ? null : Option.getOrNull(decodeRecord(text));

  let expectedSocket = path.join(folder, "c.sock");
  if (Buffer.byteLength(expectedSocket) > SOCKET_PATH_LIMIT_BYTES) {
    const shortFolder = path.join(shortSocketRoot, `yoyo-nb-${uid}`);
    if (!(yield* isPrivateFolder(shortFolder, uid))) return null;
    expectedSocket = path.join(shortFolder, `${shortKey}.sock`);
  }
  return record?.controlSocket === expectedSocket ? record : null;
});

export const readBridgeStatus = (controlSocket: string) =>
  callControlSocket({
    socketPath: controlSocket,
    line: STATUS_LINE,
    reply: StatusReply,
    timeout: "5 seconds",
  });

/**
 * Checks the private folder, the discovery record and the running service against each other and
 * against the reply of `start`. Only then is the bearer worth something.
 */
export const discoverBridge = Effect.fn("BridgeControl.discover")(function* (input: {
  readonly host: BridgeHost;
  /** Canonical path of the T3 home. */
  readonly t3Home: string;
  readonly started: BridgeService;
}) {
  const record = yield* readBridgeRecord(input);
  if (record === null || !isSameInstance(record, input.started)) return yield* invalid;

  const status = yield* readBridgeStatus(record.controlSocket).pipe(
    Effect.mapError((cause) => new BridgeUnavailable({ reason: "bridge_failed", cause })),
  );
  if (status.draining) return yield* new BridgeUnavailable({ reason: "bridge_failed" });
  const { service } = status;
  if (
    !isSameInstance(record, service) ||
    service.contractVersion !== record.contractVersion ||
    service.address !== record.address
  ) {
    return yield* invalid;
  }
  return {
    service,
    bearer: Redacted.make(record.bearer, { label: "bridge bearer" }),
    controlSocket: record.controlSocket,
  };
});
