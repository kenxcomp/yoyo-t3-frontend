import {
  type BridgeEnvelope,
  BridgeHubRegistration,
  BridgeInstruction,
  decodeBridgeData,
} from "@t3tools/yoyo-link/bridge";
import { BridgeGroups } from "@t3tools/yoyo-link/groups";
import { BridgeHub } from "@t3tools/yoyo-link/hub";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { isReadable } from "../delivery/moduleAccess";
import type { ConversationTarget } from "../modulePlace";
import { bridgeBody, type BridgeConnection } from "./bridgeConnection";
import type { YoyoGroupsSummary, YoyoHubSummary } from "./model";
import { YoyoRequestError } from "./requestError";

/** One read of a module has at most so many pages. A longer list is incomplete. */
const MODULE_PAGES = 10;

export interface Pages<A> {
  /** Null if not even the envelope could be read. */
  readonly first: BridgeEnvelope | null;
  readonly pages: ReadonlyArray<A>;
  readonly end: "complete" | "incomplete" | "changed";
}

const readPages = Effect.fnUntraced(function* <A, I>(
  bridge: BridgeConnection,
  path: `/v1/${string}`,
  schema: Schema.Codec<A, I>,
) {
  const read = (page: `/v1/${string}`) =>
    bridge.request({ method: "GET", path: page }).pipe(
      Effect.catchIf(
        (error) => error.reason === "invalid_response",
        () => Effect.succeed(null),
      ),
    );
  const decode = (envelope: BridgeEnvelope) =>
    decodeBridgeData(schema, envelope).pipe(Effect.orElseSucceed(() => null));

  const first = yield* read(path);
  const data = first === null ? null : yield* decode(first);
  const pages = data === null ? [] : [data];
  const ended = (end: Pages<A>["end"]): Pages<A> => ({ first, pages, end });
  if (first === null || data === null || !isReadable(first.status)) return ended("incomplete");
  let cursor = first.nextCursor;
  while (cursor !== null) {
    if (pages.length === MODULE_PAGES) return ended("incomplete");
    const mark = path.includes("?") ? "&" : "?";
    const next = yield* read(`${path}${mark}cursor=${encodeURIComponent(cursor)}`);
    if (next === null || next.error !== undefined) return ended("incomplete");
    if (next.revision !== first.revision) return ended("changed");
    const page = yield* decode(next);
    if (page === null || !isReadable(next.status)) return ended("incomplete");
    pages.push(page);
    cursor = next.nextCursor;
  }
  return ended("complete");
});

/** The pages of one state of the module. If it changes in between, one more try starts. */
export const readModule = <A, I>(
  bridge: BridgeConnection,
  path: `/v1/${string}`,
  schema: Schema.Codec<A, I>,
) =>
  readPages(bridge, path, schema).pipe(
    Effect.filterOrElse(
      ({ end }) => end !== "changed",
      () => readPages(bridge, path, schema),
    ),
  );

/** `GET /v1/hub` with all its pages. It fails only if the connection is lost. */
export const readHubModule = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
): Effect.fn.Return<YoyoHubSummary, YoyoRequestError> {
  const { first, pages, end } = yield* readModule(bridge, "/v1/hub", BridgeHub);
  if (first === null) return { status: "error", registration: null, data: null, complete: false };
  const [head] = pages;
  if (head === undefined) {
    const registration = yield* decodeBridgeData(BridgeHubRegistration, first).pipe(
      Effect.map((data) => data.registration.status),
      Effect.orElseSucceed(() => null),
    );
    return { status: first.status, registration, data: null, complete: false };
  }
  return {
    status: first.status,
    registration: head.registration.status,
    data: {
      ...head,
      bus: pages.flatMap((page) => page.bus),
      queue: pages.flatMap((page) => page.queue),
      claimed: pages.flatMap((page) => page.claimed),
      info: pages.flatMap((page) => page.info),
      requests: pages.flatMap((page) => page.requests),
      today: pages.flatMap((page) => page.today),
      groupDecisions: pages.flatMap((page) => page.groupDecisions),
    },
    complete: end === "complete",
  };
});

/** `GET /v1/groups` with all its pages. It fails only if the connection is lost. */
export const readGroups = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
): Effect.fn.Return<YoyoGroupsSummary, YoyoRequestError> {
  const { first, pages, end } = yield* readModule(bridge, "/v1/groups", BridgeGroups);
  if (first === null) return { status: "error", data: null, complete: false };
  const [head] = pages;
  return {
    status: first.status,
    data: head === undefined ? null : { ...head, groups: pages.flatMap((page) => page.groups) },
    complete: end === "complete",
  };
});

/** The T3 link or thread ID that the bridge names for an item, a request or the hub. */
export const readConversation = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
  target: Exclude<ConversationTarget, { readonly thread: string }>,
) {
  const { data } = yield* bridge.read(
    {
      method: "POST",
      path: "/v1/hub/action",
      body: bridgeBody(bridge.instanceId, {
        action: "chat.link",
        target: "hub" in target ? {} : target,
        params: {},
      }),
    },
    BridgeInstruction,
  );
  const conversation = data.instruction.link ?? data.instruction.threadId;
  if (conversation === null) return yield* new YoyoRequestError({ reason: "invalid_response" });
  return conversation;
});
