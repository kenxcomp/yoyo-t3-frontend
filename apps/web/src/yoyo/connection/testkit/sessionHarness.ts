import type { BridgeEnvelope, BridgeService } from "@t3tools/yoyo-link/bridge";
import {
  decodeRendererMessage,
  encodeCompanionMessage,
  HELPER_REVISION,
  type CheckoutNames,
  type CompanionMessage,
  type CredentialsPayload,
  type EndpointFile,
  type RendererMessage,
  type YoyoContexts,
} from "@t3tools/yoyo-link/companion";
import {
  confirmationCode,
  generateSigningKey,
  keyThumbprint,
  randomNonce,
  sealCredentials,
  signPayload,
  verifyPayload,
  type PairingKey,
} from "@t3tools/yoyo-link/pairing";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { expect, vi } from "@effect/vitest";

import { AttemptStore, AttemptStoreFailed } from "../../delivery/attempts";
import { YoyoThreads } from "../../delivery/threads";
import type { YoyoSessionState } from "../model";
import { PlanRows, PlanRowsFailed } from "../../retry/planRows";
import { makeYoyoSession } from "../session";
import {
  CompanionSocketClosed,
  EndpointUnavailable,
  YoyoLocalState,
  YoyoTransport,
} from "../transport";
import { bridgeContexts, capability, catalog, contexts, registration, service } from "./fixtures";

export const envelope = (
  instanceId: string,
  data: BridgeEnvelope["data"],
  extra: Partial<BridgeEnvelope> = {},
  status = 200,
) =>
  Response.json(
    { version: 1, instanceId, status: "ok", revision: null, data, nextCursor: null, ...extra },
    { status },
  );

const refusalStatus = {
  unauthorized: 401,
  lease_required: 401,
  unknown_route: 404,
  unknown_context: 404,
  instance_changed: 409,
  lease_revoked: 409,
  draining: 503,
} as const;

export const refusal = (instanceId: string, code: keyof typeof refusalStatus) => {
  const status = refusalStatus[code];
  return Response.json(
    {
      version: 1,
      ...(status === 401 ? {} : { instanceId }),
      status: status === 409 ? "conflict" : "error",
      revision: null,
      data: null,
      nextCursor: null,
      error: { code, message: "Fixture refuses this request." },
    },
    { status },
  );
};

/** The one checkout of `bridgeContexts`. */
const listedPlace: CheckoutNames = {
  repository: "Sample",
  checkout: "Sample worktree",
};

const makeSocket = Effect.fn("SessionHarness.makeSocket")(function* (
  port: number,
  onClose: () => void,
  register: (
    contexts: YoyoContexts,
  ) => Effect.Effect<
    Pick<Extract<CompanionMessage, { readonly type: "registered" }>, "missing" | "places">
  >,
) {
  const fromRenderer = yield* Queue.unbounded<string>();
  const toRenderer = yield* Queue.unbounded<string, CompanionSocketClosed>();
  const sent: RendererMessage[] = [];
  let closed = false;
  /** The browser knows of the close, but has not reported it yet. */
  const beginClose = () => {
    closed = true;
  };
  const end = Effect.gen(function* () {
    beginClose();
    yield* Queue.fail(toRenderer, new CompanionSocketClosed());
  });
  const close = end.pipe(Effect.andThen(Effect.sync(onClose)));
  yield* Effect.addFinalizer(() => end);
  const send = (message: CompanionMessage) =>
    Queue.offer(toRenderer, encodeCompanionMessage(message));
  let contextsCount = 0;
  const answerContexts = Effect.fnUntraced(function* (contexts: YoyoContexts) {
    contextsCount += 1;
    const count = contextsCount;
    yield* register(contexts).pipe(
      Effect.flatMap((registered) => send({ type: "registered", count, ...registered })),
      Effect.forkDetach({ startImmediately: true }),
    );
  });
  return {
    port,
    sent,
    isClosed: () => closed,
    beginClose,
    close,
    renderer: {
      isOpen: () => !closed,
      send: (text: string) =>
        Effect.suspend(() =>
          closed
            ? Effect.fail(new CompanionSocketClosed())
            : decodeRendererMessage(text).pipe(
                Effect.orDie,
                Effect.tap((message) => Effect.sync(() => void sent.push(message))),
                Effect.tap(() => Queue.offer(fromRenderer, text)),
                Effect.flatMap((message) =>
                  message.type === "contexts" ? answerContexts(message.contexts) : Effect.void,
                ),
              ),
        ),
      receive: Queue.take(toRenderer),
    },
    send,
    next: <T extends RendererMessage["type"]>(type: T) =>
      Effect.gen(function* () {
        const message = yield* Queue.take(fromRenderer).pipe(Effect.flatMap(decodeRendererMessage));
        expect(message.type).toBe(type);
        if (message.type !== type) throw new Error(`Expected ${type}, received ${message.type}`);
        return message as Extract<RendererMessage, { type: T }>;
      }),
  };
});
type Socket = Effect.Success<ReturnType<typeof makeSocket>>;

export const handshake = Effect.fn("SessionHarness.handshake")(function* (
  socket: Socket,
  signer: PairingKey,
  resumeOnly: boolean,
  shared: YoyoContexts = contexts,
) {
  const open = yield* socket.next("open");
  expect(open).toMatchObject({ version: 1, locale: "en", resumeOnly });
  const sid = yield* randomNonce;
  const nonce = yield* randomNonce;
  const signThumbprint = yield* keyThumbprint(open.signKey);
  const encryptThumbprint = yield* keyThumbprint(open.encryptKey);
  const challengePayload = { sid, nonce, signThumbprint, encryptThumbprint };
  const challenge = yield* signPayload("challenge", signer, challengePayload);
  yield* socket.send({ type: "challenge", challenge });
  const { proof } = yield* socket.next("prove");
  expect(yield* verifyPayload("proof", open.signKey, proof)).toEqual({
    sid,
    nonce,
    companionThumbprint: signer.thumbprint,
  });
  const code = yield* confirmationCode({
    ...challengePayload,
    companionThumbprint: signer.thumbprint,
  });
  const connect = Effect.gen(function* () {
    expect((yield* socket.next("contexts")).contexts).toEqual(shared);
    const { request } = yield* socket.next("connect");
    const attempt = yield* verifyPayload("connect", open.signKey, request);
    expect(attempt.sid).toBe(sid);
    return attempt;
  });

  return {
    open,
    code,
    connect,
    paired: socket.send({ type: "paired", consumerId: signThumbprint }),
    credential: (requestNonce: string, overrides: Partial<CredentialsPayload> = {}, key = signer) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const token = yield* sealCredentials({
          signer: key,
          recipient: open.encryptKey,
          payload: {
            sid,
            requestNonce,
            audience: signThumbprint,
            expires: now + 30_000,
            address: "127.0.0.1",
            port: service.port,
            service,
            bearer: "fixture-bearer-first",
            lease: "fixture-lease-first",
            ...overrides,
          },
        });
        return { type: "credentials", token } as const;
      }),
    tick: (counter: number, key = signer, tickSid = sid) =>
      Effect.gen(function* () {
        const payload = { sid: tickSid, counter, nonce: yield* randomNonce };
        yield* socket.send({ type: "tick", tick: yield* signPayload("tick", key, payload) });
        return payload;
      }),
    alive: Effect.gen(function* () {
      const { answer } = yield* socket.next("alive");
      return yield* verifyPayload("alive", open.signKey, answer);
    }),
  };
});

export interface Request {
  readonly url: string;
  readonly init: RequestInit;
  readonly path: string;
  readonly method: string;
}

export const harness = Effect.fn("SessionHarness.make")(function* (ports?: {
  readonly threads: YoyoThreads["Service"];
  readonly attempts: AttemptStore["Service"];
  readonly planRows?: PlanRows["Service"];
}) {
  const signer = yield* generateSigningKey();
  const sockets = yield* Queue.unbounded<Socket>();
  const attempts = yield* Queue.unbounded<number>();
  const opened: Socket[] = [];
  const requests = yield* Queue.unbounded<Request>();
  const calls: Request[] = [];
  let endpoint: EndpointFile | null = {
    schema: 1,
    port: 41211,
    publicKey: signer.publicKey,
    helper: HELPER_REVISION,
  };
  let failOpening = false;
  let socketAttempts = 0;
  let endpointReads = 0;
  let currentService: BridgeService = service;
  let knownContexts = true;
  let localContexts = contexts;
  let onLook = () => {};
  let localFacts: ReturnType<YoyoLocalState["Service"]["facts"]> = Effect.succeed({
    catalog,
    runs: [],
  });
  /** The registrations of this window at the bridge. */
  const registrations = {
    /** Holds back the ones that begin while it is set, and with them their confirmation. */
    gate: null as Deferred.Deferred<void> | null,
    /** The conversations that the bridge skips. */
    missing: [] as ReadonlyArray<string>,
    atBridge: (_threads: YoyoContexts["threads"]): void => {},
    /** The checkout that the companion finds for a folder. */
    placeOf: (_folder: string): CheckoutNames | null => listedPlace,
  };
  const register = Effect.fnUntraced(function* ({ threads }: YoyoContexts) {
    const { gate, missing } = registrations;
    if (gate !== null) yield* Deferred.await(gate);
    const known = threads.filter(({ threadId }) => !missing.includes(threadId));
    registrations.atBridge(known);
    const places = known.flatMap(({ threadId, checkout }) => {
      const place = registrations.placeOf(checkout);
      return place === null ? [] : [{ ...place, threads: [threadId] }];
    });
    return { missing, places };
  });
  let respond: (request: Request) => Response | Promise<Response> | undefined = () => undefined;
  const transport = Layer.succeed(YoyoTransport, {
    readEndpoint: Effect.suspend(() => {
      endpointReads += 1;
      return endpoint === null
        ? Effect.fail(new EndpointUnavailable({ reason: "companion_missing" }))
        : Effect.succeed(endpoint);
    }),
    openSocket: (port, onClose) =>
      Effect.gen(function* () {
        socketAttempts += 1;
        yield* Queue.offer(attempts, socketAttempts);
        if (failOpening) return yield* new CompanionSocketClosed();
        const socket = yield* makeSocket(port, onClose, register);
        opened.push(socket);
        yield* Queue.offer(sockets, socket);
        return socket.renderer;
      }),
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      const method = init.method ?? "GET";
      const request = { url, init, path, method };
      calls.push(request);
      Queue.offerUnsafe(requests, request);
      const custom = respond(request);
      if (custom !== undefined) return custom;
      const id = currentService.instanceId;
      if (method === "POST" && path === "/v1/consumer")
        return envelope(id, { helloExpiresInSeconds: 45, capability });
      if (method === "GET" && path === "/v1/contexts")
        return envelope(id, knownContexts ? bridgeContexts(id) : { repositories: [] });
      if (path === "/v1/hub") return envelope(id, { registration });
      if (method === "POST" && path === "/v1/contexts")
        return envelope(id, { catalog: { expiresInSeconds: 300 }, runs: { expiresInSeconds: 60 } });
      return refusal(id, "unknown_route");
    },
  });
  const local = Layer.succeed(YoyoLocalState, {
    locale: Effect.succeed("en" as const),
    contexts: Effect.sync(() => {
      onLook();
      return localContexts;
    }),
    contextChanges: Stream.never,
    facts: () => Effect.suspend(() => localFacts),
  });
  const threads = Layer.succeed(
    YoyoThreads,
    ports?.threads ?? {
      environmentId: Effect.succeed(null),
      gate: () => Effect.succeed({ open: false, reason: "offline" } as const),
      send: () => Effect.die("This test sends no message."),
      find: () => Effect.succeed({ status: "unreadable" } as const),
    },
  );
  const attemptStore = Layer.succeed(
    AttemptStore,
    ports?.attempts ?? {
      all: Effect.succeed(new Map()),
      update: () => Effect.fail(new AttemptStoreFailed({})),
      remove: () => Effect.void,
    },
  );
  const planRows = Layer.succeed(
    PlanRows,
    ports?.planRows ?? {
      all: Effect.succeed(new Map()),
      update: () => Effect.fail(new PlanRowsFailed({})),
    },
  );
  const session = yield* makeYoyoSession.pipe(
    Effect.provide(Layer.mergeAll(transport, local, threads, attemptStore, planRows)),
  );
  const snapshots: YoyoSessionState[] = [];
  yield* SubscriptionRef.changes(session.state).pipe(
    Stream.runForEach((state) => Effect.sync(() => void snapshots.push(state))),
    Effect.forkScoped({ startImmediately: true }),
  );
  const state = (match: (value: YoyoSessionState) => boolean) =>
    SubscriptionRef.changes(session.state).pipe(
      Stream.filter(match),
      Stream.runHead,
      Effect.map((value) => {
        if (value._tag === "None") throw new Error("Session state stream ended");
        return value.value;
      }),
    );
  const request = (method: string, path: string) =>
    Effect.gen(function* () {
      const next = yield* Queue.take(requests);
      expect([next.method, next.path]).toEqual([method, path]);
      return next;
    });
  return {
    session,
    calls,
    snapshots,
    opened,
    state,
    request,
    signer,
    attempts: () => socketAttempts,
    /** The number of the next attempt that no one has waited for. */
    attempt: Queue.take(attempts),
    endpointReads: () => endpointReads,
    socket: Queue.take(sockets),
    setEndpoint: (publicKey: PairingKey["publicKey"], port: number) => {
      endpoint = { schema: 1, publicKey, port, helper: HELPER_REVISION };
    },
    /** Null while the companion has written no file. */
    setEndpointFile: (file: EndpointFile | null) => {
      endpoint = file;
    },
    failOpening: (fail: boolean) => {
      failOpening = fail;
    },
    setService: (value: BridgeService) => {
      currentService = value;
    },
    contexts: () => localContexts,
    setContexts: (value: typeof contexts) => {
      localContexts = value;
    },
    /** Runs at each look of the window at the contexts in T3. It can't change what that one sees. */
    onLook: (look: () => void) => {
      onLook = () => queueMicrotask(look);
    },
    setFacts: (value: typeof localFacts) => {
      localFacts = value;
    },
    registrations,
    withoutContexts: () => {
      knownContexts = false;
    },
    respond: (value: typeof respond) => {
      respond = value;
    },
  };
});
export type Harness = Effect.Success<ReturnType<typeof harness>>;

export const start = Effect.fn("SessionHarness.start")(function* (test: Harness) {
  const now = yield* Clock.currentTimeMillis;
  if (now < 1_800_000_000_000) yield* TestClock.setTime(1_800_000_000_000);
  expect(test.opened).toHaveLength(0);
  expect(test.endpointReads()).toBe(0);
  using _generateKey = vi.isMockFunction(crypto.subtle.generateKey)
    ? undefined
    : vi.spyOn(crypto.subtle, "generateKey");
  yield* test.session.setPageOpen(true).pipe(Effect.forkScoped({ startImmediately: true }));
  yield* TestClock.adjust(0);
  yield* Effect.yieldNow;
  // The stub performs no work. Once startup reaches real WebCrypto, wait for the socket.
  expect(
    test.endpointReads() > 0 || vi.mocked(crypto.subtle.generateKey).mock.calls.length > 0,
    "Opening Yoyo should read the endpoint or begin generating pairing keys",
  ).toBe(true);
  return yield* test.socket;
});

export const pair = Effect.fn("SessionHarness.pair")(function* (test: Harness) {
  const socket = yield* start(test);
  const protocol = yield* handshake(socket, test.signer, false, test.contexts());
  yield* socket.send({ type: "approval", state: "waiting" });
  expect(yield* test.state((state) => state.status === "approval")).toEqual({
    status: "approval",
    step: "waiting",
    code: protocol.code,
  });
  yield* protocol.paired;
  const attempt = yield* protocol.connect;
  expect(attempt.counter).toBe(1);
  return { socket, protocol, attempt };
});

export const ready = Effect.fn("SessionHarness.ready")(function* (test: Harness) {
  const paired = yield* pair(test);
  yield* paired.socket.send(yield* paired.protocol.credential(paired.attempt.requestNonce));
  yield* test.request("POST", "/v1/consumer");
  yield* test.request("GET", "/v1/contexts");
  yield* test.request("GET", "/v1/hub");
  yield* test.request("POST", "/v1/contexts");
  yield* test.state((value) => value.status === "ready" && value.view.facts === "published");
  return paired;
});
