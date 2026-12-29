import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture uses exact paths for its executable and shell cwd.
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import { listing } from "../../testkit/payload.ts";
import { link, put, setupFixture, type SetupFixture } from "../../testkit/setup.ts";

const invoke = Effect.fn("SetupFixture.invokeBootstrap")(function* (
  env: SetupFixture,
  path: string,
  script = new URL("../../setup.sh", import.meta.url).pathname,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const process = yield* spawner.spawn(
    ChildProcess.make("/bin/sh", [NodePath.relative(env.home, script), "install", "--no-load"], {
      cwd: env.home,
      env: { HOME: env.home, PATH: path },
      extendEnv: false,
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  const [stdout, stderr] = yield* Effect.all(
    [
      process.stdout.pipe(
        Stream.decodeText(),
        Stream.runFold(
          () => "",
          (text, chunk) => text + chunk,
        ),
      ),
      process.stderr.pipe(
        Stream.decodeText(),
        Stream.runFold(
          () => "",
          (text, chunk) => text + chunk,
        ),
      ),
    ],
    { concurrency: "unbounded" },
  );
  return { status: Number(yield* process.exitCode), stdout, stderr };
});

it.live.each(["missing", "outdated"] as const)(
  "YB-05 the shell explains %s Node without changing the home",
  (node) =>
    Effect.gen(function* () {
      const env = yield* setupFixture();
      const tools = NodePath.join(env.home, "shell-tools");
      yield* link("/usr/bin/dirname", NodePath.join(tools, "dirname"));
      if (node === "outdated") {
        // It runs what it is given, as an old Node does, and only names another version.
        const version = NodePath.join(env.home, "old-version.cjs");
        yield* put(
          version,
          'Object.defineProperty(process, "versions", { value: { ...process.versions, node: "20.0.0" } });\n',
        );
        yield* put(
          NodePath.join(tools, "node"),
          `#!/bin/sh\nexec '${env.host.nodePath}' -r '${version}' "$@"\n`,
          0o755,
        );
      }
      const before = yield* Effect.promise(() => listing(env.home));
      const result = yield* invoke(env, tools).pipe(Effect.provide(env.layer));
      expect(result).toEqual({
        status: 1,
        stdout: "",
        stderr: "Yoyo needs Node 22.16 or newer. Install it, then run this command again.\n",
      });
      expect(yield* Effect.promise(() => listing(env.home))).toEqual(before);
    }),
);

it.live("YB-14 the shell runs the payload beside a relative setup path containing spaces", () =>
  Effect.gen(function* () {
    const env = yield* setupFixture();
    const folder = NodePath.join(env.home, "a frontend with spaces", "yoyo-package");
    const script = NodePath.join(folder, "setup");
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner.pipe(Effect.provide(env.layer));
    yield* put(
      NodePath.join(folder, "companion.mjs"),
      "console.log(process.argv.slice(2).join(' '));\n",
    );
    const copy = yield* spawner.spawn(
      ChildProcess.make("/bin/cp", [new URL("../../setup.sh", import.meta.url).pathname, script], {
        env: { HOME: env.home },
        extendEnv: false,
      }),
    );
    expect(Number(yield* copy.exitCode)).toBe(0);
    const result = yield* invoke(
      env,
      `${NodePath.dirname(env.host.nodePath)}:/usr/bin:/bin`,
      script,
    ).pipe(Effect.provide(env.layer));
    expect(result).toEqual({ status: 0, stdout: "install --no-load\n", stderr: "" });
  }),
);
