import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/** Nearly every program that the companion starts answers with a few lines at most. */
const OUTPUT_LIMIT_BYTES = 64 * 1024;

export class CommandError extends Schema.TaggedError<CommandError>()("CommandError", {
  program: Schema.String,
  stage: Schema.Literals(["run", "timeout", "output", "exit"]),
  exitCode: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `${this.program} failed (${this.stage}${this.exitCode === undefined ? "" : ` ${this.exitCode}`}).`;
  }
}

export interface CommandInput {
  /** The name for errors. The path and the arguments stay out of them. */
  readonly program: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly stdin?: string;
  readonly env?: Record<string, string>;
  readonly timeout: Duration.Input;
  readonly maxOutputBytes?: number;
}

/** Runs one program to its end. An interruption or the time limit kills it. */
export const runCommand = Effect.fn("Companion.runCommand")(function* (input: CommandInput) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const failed = (cause: unknown) =>
    new CommandError({ program: input.program, stage: "run", cause });
  const run = Effect.gen(function* () {
    const handle = yield* spawner
      .spawn(
        ChildProcess.make(input.command, input.args, {
          stdin:
            input.stdin === undefined
              ? "ignore"
              : Stream.make(new TextEncoder().encode(input.stdin)),
          stdout: "pipe",
          stderr: "ignore",
          extendEnv: true,
          forceKillAfter: "1 second",
          ...(input.env === undefined ? {} : { env: input.env }),
        }),
      )
      .pipe(Effect.mapError(failed));
    const chunks = yield* handle.stdout.pipe(
      Stream.mapError(failed),
      Stream.runFoldEffect(
        () => ({ parts: [] as Array<Uint8Array>, bytes: 0 }),
        (state, chunk) => {
          const bytes = state.bytes + chunk.byteLength;
          if (bytes > (input.maxOutputBytes ?? OUTPUT_LIMIT_BYTES)) {
            return Effect.fail(new CommandError({ program: input.program, stage: "output" }));
          }
          state.parts.push(chunk);
          return Effect.succeed({ parts: state.parts, bytes });
        },
      ),
    );
    const exitCode = yield* handle.exitCode.pipe(Effect.mapError(failed));
    return { stdout: Buffer.concat(chunks.parts).toString("utf8"), exitCode: Number(exitCode) };
  });
  return yield* run.pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: input.timeout,
      orElse: () => Effect.fail(new CommandError({ program: input.program, stage: "timeout" })),
    }),
  );
});
