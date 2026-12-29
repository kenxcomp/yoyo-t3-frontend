import {
  COMPANION_PATH,
  COMPANION_SUBPROTOCOL,
  ENDPOINT_FILE_NAME,
  EndpointFile,
} from "@t3tools/yoyo-link/companion";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";

import { originFrame } from "./originFrame";
import { CompanionSocketClosed, EndpointUnavailable, YoyoTransport } from "./transport";

/** The session reads each message at once. A companion that floods it loses the socket. */
const UNREAD_MESSAGES = 64;

const decodeEndpoint = Schema.decodeUnknownEffect(Schema.fromJsonString(EndpointFile));
const missing = new EndpointUnavailable({ reason: "companion_missing" });

const fetchEndpointFile = async (signal: AbortSignal) => {
  const response = await fetch(`/${ENDPOINT_FILE_NAME}`, { cache: "no-store", signal });
  return response.ok ? await response.text() : null;
};

const readEndpoint = Effect.gen(function* () {
  // Such a frontend has no folder for the file, and its server answers with the page instead.
  if (import.meta.env.DEV) return yield* new EndpointUnavailable({ reason: "development_server" });
  const text = yield* Effect.tryPromise({
    try: fetchEndpointFile,
    catch: () => missing,
  }).pipe(Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.fail(missing) }));
  if (text === null) return yield* missing;
  return yield* decodeEndpoint(text).pipe(
    Effect.mapError((cause) => new EndpointUnavailable({ reason: "endpoint_invalid", cause })),
  );
});

const openSocket = Effect.fnUntraced(function* (port: number, onClose: () => void) {
  const inbox = yield* Queue.dropping<string, CompanionSocketClosed>(UNREAD_MESSAGES);
  let isReleased = false;
  const failed = (cause: unknown) => new CompanionSocketClosed({ cause });
  const frame = yield* Effect.tryPromise({ try: originFrame, catch: failed }).pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.fail(new CompanionSocketClosed({})),
    }),
  );
  const socket = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        new frame.WebSocket(`ws://127.0.0.1:${port}${COMPANION_PATH}`, COMPANION_SUBPROTOCOL),
      catch: failed,
    }),
    (opened) =>
      Effect.sync(() => {
        isReleased = true;
        opened.close();
      }),
  );
  const closed = new CompanionSocketClosed({});
  const end = () => {
    Queue.failCauseUnsafe(inbox, Cause.fail(closed));
    if (!isReleased) onClose();
  };
  socket.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (typeof event.data === "string" && Queue.offerUnsafe(inbox, event.data)) return;
    socket.close();
    end();
  });
  const opened = Effect.callback<void, CompanionSocketClosed>((resume) => {
    socket.addEventListener("open", () => resume(Effect.void));
    socket.addEventListener("close", () => {
      end();
      resume(Effect.fail(closed));
    });
  });
  yield* opened;
  const isOpen = () => socket.readyState === WebSocket.OPEN;
  return {
    isOpen,
    send: (text: string) =>
      Effect.suspend(() => {
        if (!isOpen()) return closed;
        socket.send(text);
        return Effect.void;
      }),
    receive: Queue.take(inbox),
  };
});

/** The real browser. This fetch has no tracing around it, because its headers are secret. */
export const layer = Layer.succeed(YoyoTransport, {
  readEndpoint,
  openSocket,
  fetch: async (url, init) => (await originFrame()).fetch(url, init),
});
