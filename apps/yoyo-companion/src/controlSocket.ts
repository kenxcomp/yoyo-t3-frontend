import * as NodeNet from "node:net";

import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The bridge accepts and sends no longer line. */
export const CONTROL_LINE_LIMIT_BYTES = 1024 * 1024;

/** It names only the stage, because a request and a reply can hold a lease. */
export class ControlSocketError extends Schema.TaggedError<ControlSocketError>()(
  "ControlSocketError",
  { stage: Schema.Literals(["connection", "timeout", "reply"]) },
) {
  override get message(): string {
    return `The bridge did not answer on its control socket (${this.stage}).`;
  }
}

/** A refusal by the bridge. `code` is its own text, which can be newer than this program. */
export class ControlRefusedError extends Schema.TaggedError<ControlRefusedError>()(
  "ControlRefusedError",
  { code: Schema.String },
) {
  override get message(): string {
    return "The bridge refused a control request.";
  }
}

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      ok: Schema.Literal(false),
      error: Schema.Struct({ code: Schema.String }),
    }),
  ),
);

const exchange = (socketPath: string, line: string) =>
  Effect.callback<string, ControlSocketError>((resume) => {
    const chunks: Array<Buffer> = [];
    let bytes = 0;
    const socket = NodeNet.connect({ path: socketPath });
    const finish = (result: Effect.Effect<string, ControlSocketError>) => {
      resume(result);
      socket.destroy();
    };
    socket.on("connect", () => socket.write(`${line}\n`));
    socket.on("data", (chunk) => {
      const end = chunk.indexOf(0x0a);
      bytes += chunk.byteLength;
      if (bytes > CONTROL_LINE_LIMIT_BYTES + 1) {
        finish(Effect.fail(new ControlSocketError({ stage: "reply" })));
        return;
      }
      chunks.push(end === -1 ? chunk : chunk.subarray(0, end));
      if (end !== -1) finish(Effect.succeed(Buffer.concat(chunks).toString("utf8")));
    });
    socket.on("end", () => finish(Effect.fail(new ControlSocketError({ stage: "reply" }))));
    socket.on("error", () => finish(Effect.fail(new ControlSocketError({ stage: "connection" }))));
    return Effect.sync(() => socket.destroy());
  });

/** One request on its own connection, as the bridge expects it. */
export const callControlSocket = Effect.fn("ControlSocket.call")(function* <A, I>(input: {
  readonly socketPath: string;
  readonly line: string;
  readonly reply: Schema.Codec<A, I>;
  readonly timeout: Duration.Input;
}) {
  const text = yield* exchange(input.socketPath, input.line).pipe(
    Effect.timeoutOrElse({
      duration: input.timeout,
      orElse: () => Effect.fail(new ControlSocketError({ stage: "timeout" })),
    }),
  );
  const refusal = decodeRefusal(text);
  if (Option.isSome(refusal)) {
    return yield* new ControlRefusedError({ code: refusal.value.error.code });
  }
  // oxlint-disable-next-line t3code/no-inline-schema-compile -- the reply schema is a parameter.
  const reply = Schema.decodeOption(Schema.fromJsonString(input.reply))(text);
  if (Option.isNone(reply)) return yield* new ControlSocketError({ stage: "reply" });
  return reply.value;
});
