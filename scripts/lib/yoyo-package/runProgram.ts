import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { PackageError } from "./PackageError.ts";

/** Runs a program to its end and gives its standard output. Standard error goes to the terminal. */
export const runProgram = Effect.fn("YoyoPackage.runProgram")(function* (input: {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  /** What a failure means. */
  readonly reason: PackageError["reason"];
  readonly subject?: string;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const failure = { reason: input.reason, subject: input.subject ?? input.program };
  const [output, exitCode] = yield* spawner
    .spawn(
      ChildProcess.make(input.program, input.args, {
        cwd: input.cwd,
        env: input.env,
        extendEnv: true,
        stdin: "ignore",
        stderr: "inherit",
      }),
    )
    .pipe(
      Effect.flatMap((child) =>
        Effect.all([Stream.mkString(Stream.decodeText(child.stdout)), child.exitCode], {
          concurrency: "unbounded",
        }),
      ),
      Effect.mapError((cause) => new PackageError({ ...failure, cause })),
    );
  if (exitCode !== 0) {
    return yield* new PackageError({ ...failure, cause: { exitCode, output } });
  }
  return output;
}, Effect.scoped);
