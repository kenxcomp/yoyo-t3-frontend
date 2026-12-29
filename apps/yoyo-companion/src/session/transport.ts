// oxlint-disable effecttsgo/node-builtin-import -- the upgrade checks need the raw request and socket.
import * as NodeHttp from "node:http";
import type * as NodeStream from "node:stream";

import {
  COMPANION_LIMITS,
  COMPANION_ORIGINS,
  COMPANION_PATH,
  COMPANION_SUBPROTOCOL,
} from "@t3tools/yoyo-link/companion";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { WebSocket, WebSocketServer } from "ws";

/** A renderer waits for answers, so more unread messages than this are no renderer of ours. */
const UNREAD_MESSAGES = 16;
/** What a window that stopped reading may leave behind before its socket ends. */
const UNSENT_BYTES = 1024 * 1024;
const CONNECTIONS = 64;

export interface RendererSocket {
  /** Ends when the socket is closed and the last message is taken. */
  readonly messages: Queue.Dequeue<string, Cause.Done>;
  /** Does nothing on a closed socket. */
  readonly send: (text: string) => void;
  readonly close: () => void;
  readonly isOpen: () => boolean;
  /** True after `close`, but not when the renderer closed it. */
  readonly isClosedHere: () => boolean;
}

export class ListenError extends Schema.TaggedError<ListenError>()("ListenError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The local port could not be opened.";
  }
}

const refuse = (socket: NodeStream.Duplex, status: string) => {
  socket.on("error", () => socket.destroy());
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () =>
    socket.destroy(),
  );
};

/** Exact values only. A page that rebinds its DNS name to 127.0.0.1 fails on `Host`. */
const isAllowed = (request: NodeHttp.IncomingMessage, port: number) => {
  const { host, origin } = request.headers;
  const protocols = request.headers["sec-websocket-protocol"]?.split(",") ?? [];
  return (
    request.method === "GET" &&
    request.url === COMPANION_PATH &&
    host === `127.0.0.1:${port}` &&
    COMPANION_ORIGINS.some((allowed) => allowed === origin) &&
    protocols.some((protocol) => protocol.trim() === COMPANION_SUBPROTOCOL)
  );
};

const adopt = (socket: WebSocket): RendererSocket => {
  const messages = Effect.runSync(Queue.bounded<string, Cause.Done>(UNREAD_MESSAGES));
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    Queue.endUnsafe(messages);
    socket.close();
  };
  socket.on("message", (data, isBinary) => {
    if (closing) return;
    // `ws` delivers text as one Buffer with its default binary type.
    const accepted = !isBinary && Buffer.isBuffer(data);
    if (!accepted || !Queue.offerUnsafe(messages, data.toString("utf8"))) close();
  });
  socket.on("error", () => socket.terminate());
  socket.on("close", () => Queue.endUnsafe(messages));
  return {
    messages,
    send: (text) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.send(text);
      if (socket.bufferedAmount > UNSENT_BYTES) socket.terminate();
    },
    close,
    isOpen: () => !closing && socket.readyState === WebSocket.OPEN,
    isClosedHere: () => closing,
  };
};

/** Listens on a free loopback port until the scope closes, which drops every socket. */
export const listen = Effect.fn("SessionServer.listen")(function* (
  onSocket: (socket: RendererSocket) => void,
) {
  const sockets = new WebSocketServer({
    noServer: true,
    clientTracking: true,
    maxPayload: COMPANION_LIMITS.contextsMessageBytes,
    handleProtocols: () => COMPANION_SUBPROTOCOL,
  });
  let port = 0;
  const server = NodeHttp.createServer((_request, response) => {
    response.writeHead(404, { Connection: "close", "Content-Length": 0 }).end();
  });
  server.maxConnections = CONNECTIONS;
  server.on("upgrade", (request, socket, head) => {
    if (!isAllowed(request, port)) return refuse(socket, "404 Not Found");
    if (sockets.clients.size >= COMPANION_LIMITS.sockets) {
      return refuse(socket, "503 Service Unavailable");
    }
    sockets.handleUpgrade(request, socket, head, (accepted) => onSocket(adopt(accepted)));
  });

  yield* Effect.acquireRelease(
    Effect.callback<void, ListenError>((resume) => {
      server.once("error", (cause) => resume(Effect.fail(new ListenError({ cause }))));
      server.listen({ host: "127.0.0.1", port: 0 }, () => resume(Effect.void));
    }),
    () =>
      Effect.callback<void>((resume) => {
        for (const client of sockets.clients) client.terminate();
        server.close(() => resume(Effect.void));
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (address === null || typeof address === "string") {
    return yield* new ListenError({ cause: "The server has no port." });
  }
  port = address.port;
  return port;
});
