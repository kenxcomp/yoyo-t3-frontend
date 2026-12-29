import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Independent SHA-256 oracle for the package digest.
import * as NodeCrypto from "node:crypto";

import { buildPackage, type BuildPackageInput } from "./lib/yoyo-package/buildPackage.ts";
import { checkPackage } from "./lib/yoyo-package/checkPackage.ts";

const plugins = [
  ["t3-workflow", "t3-branch-coordinator"],
  ["t3-tri-plan", "t3-tri-plan"],
  ["t3-cr-loop", "t3-cr-loop"],
] as const;

const installer = (skill: string) => `#!/bin/sh
set -eu
operation=install
while [ "$#" -gt 0 ]; do
  case "$1" in
    --target) target=$2; shift 2 ;;
    --check) operation=check; shift ;;
    --uninstall) operation=uninstall; shift ;;
    *) exit 2 ;;
  esac
done
source=$(cd "$(dirname "$0")/../skills/${skill}" && pwd)
link=\${target:?}/${skill}
test -f "$source/SKILL.md"
case "$operation" in
  install) mkdir -p "$target"; ln -s "$source" "$link" ;;
  check) test "$(readlink "$link")" = "$source" ;;
  uninstall) rm "$link" ;;
esac
`;

interface FixtureFile {
  readonly contents: string;
  readonly mode: "0644" | "0755";
}

const file = (contents: string, mode: FixtureFile["mode"] = "0644"): FixtureFile => ({
  contents,
  mode,
});

const runtimeSnapshot: Readonly<Record<string, FixtureFile>> = {
  LICENSE: file("Snapshot fixture license\n"),
  "plugins/t3-workflow/nativebridge/__init__.py": file("CONTRACT = 1\n"),
  "plugins/t3-workflow/scripts/t3-native-bridge.py": file("# Bridge fixture\n", "0755"),
  "plugins/t3-workflow/policy/test_gate.py": file("# Runtime policy\n"),
  "plugins/t3-workflow/policy/test_scope.py": file("# Runtime scope\n"),
  "plugins/t3-workflow/references/test-scope.md": file("Runtime reference\n"),
  "plugins/t3-workflow/references/test-policy.schema.json": file("{}\n"),
  "plugins/t3-workflow/.codex-plugin/plugin.json": file('{"name":"t3-workflow"}\n'),
  ...Object.fromEntries(
    plugins.flatMap(([plugin, skill]) => [
      [`plugins/${plugin}/scripts/install-skills.sh`, file(installer(skill), "0755")],
      [
        `plugins/${plugin}/skills/${skill}/SKILL.md`,
        file(`# ${skill}\nExample: /Users/example/skills\n`),
      ],
    ]),
  ),
};

const omittedSnapshot = Object.fromEntries(
  [
    "plugins/t3-workflow/tests/check.py",
    "plugins/t3-tri-plan/scripts/fixtures/sample.json",
    "plugins/t3-workflow/benchmarks/speed.py",
    "plugins/t3-cr-loop/docs/images/sample.png",
    "plugins/t3-workflow/scripts/test_setup.py",
    "plugins/t3-workflow/scripts/test-setup.sh",
  ].map((path) => [path, file("Omitted fixture\n")]),
);

const snapshot = { ...runtimeSnapshot, ...omittedSnapshot };
const webFiles = {
  "index.html": file("<main>Fixture</main>\n"),
  "yoyo-frontend.json": file('{"appId":"yoyo-t3-frontend"}\n'),
  "assets/index.js": file("export {};\n"),
};
const license = file("Frontend fixture license\n");
const noticeFile = file("Frontend fixture notice\n");
const companion = file("export {};\n");
const setup = file('#!/bin/sh\nexec node "$(dirname "$0")/companion.mjs" "$@"\n', "0755");
const archivePayload = {
  setup,
  "companion.mjs": companion,
  ...Object.fromEntries(
    Object.entries(runtimeSnapshot).map(([path, value]) => [`yoyo/${path}`, value]),
  ),
};
const hash = (contents: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(contents).digest("hex");
const list = (files: Readonly<Record<string, FixtureFile>>) =>
  Object.keys(files)
    .sort()
    .map((path) => {
      const { contents, mode } = files[path]!;
      return { path, mode, sha256: hash(contents) };
    });
const digest = (files: Readonly<Record<string, FixtureFile>>) =>
  hash(
    list(files)
      .map(({ mode, sha256, path }) => `${mode} ${sha256} ${path}\n`)
      .join(""),
  );

const writeFiles = Effect.fn("YoyoPackageTest.writeFiles")(function* (
  folder: string,
  files: Readonly<Record<string, FixtureFile>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const [relative, { contents, mode }] of Object.entries(files)) {
    const destination = path.join(folder, relative);
    yield* fs.makeDirectory(path.dirname(destination), { recursive: true });
    yield* fs.writeFileString(destination, contents);
    yield* fs.chmod(destination, Number.parseInt(mode, 8));
  }
});

const gitEnv = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Package Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "Package Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
  GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
};

const fixture = Effect.fn("YoyoPackageTest.fixture")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* fs.makeTempDirectoryScoped();
  const yoyoRepository = path.join(root, "snapshot");
  const webDist = path.join(root, "web");
  const git = (...args: ReadonlyArray<string>) =>
    spawner.string(
      ChildProcess.make("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: yoyoRepository,
        env: gitEnv,
      }),
    );
  yield* writeFiles(yoyoRepository, snapshot);
  yield* git("init", "--template=");
  yield* git("add", "--force", "--", "LICENSE", "plugins");
  yield* git("commit", "-m", "Snapshot fixture");
  const commit = (yield* git("rev-parse", "HEAD")).trim();
  yield* writeFiles(webDist, {
    ...webFiles,
    "assets/index.js.map": file("{}\n"),
    "yoyo-companion.json": file("{}\n"),
    "t3ext-manifest.json": file("{}\n"),
    ".vite/manifest.json": file("{}\n"),
  });
  yield* writeFiles(root, { "companion.mjs": companion, "setup.sh": setup, LICENSE: license });
  const input: BuildPackageInput = {
    webDist,
    companionBundle: path.join(root, "companion.mjs"),
    setupScript: path.join(root, "setup.sh"),
    license: path.join(root, "LICENSE"),
    lock: { repository: yoyoRepository, commit, digest: digest(snapshot) },
    yoyoRepository,
    outDir: path.join(root, "release"),
    appVersion: "0.0.1",
    frontendCommit: "1".repeat(40),
    privatePaths: [root],
  };
  return { root, input, git, yoyoRepository };
});

const manifest = (input: BuildPackageInput) => ({
  schema: 1,
  id: digest(archivePayload).slice(0, 16),
  frontendCommit: input.frontendCommit,
  appVersion: input.appVersion,
  yoyoCommit: input.lock.commit,
  helper: 1,
  files: list(archivePayload),
});
const archiveFiles = {
  ...webFiles,
  LICENSE: license,
  ...Object.fromEntries(
    Object.entries(archivePayload).map(([path, value]) => [`yoyo-package/${path}`, value]),
  ),
};
const manifestPath = "yoyo-package/manifest.json";

const tar = (...args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.string(ChildProcess.make("tar", args)),
  );
const archiveEntries = (archive: string) =>
  tar("-tzf", archive).pipe(
    Effect.map((entries) =>
      entries
        .trim()
        .split("\n")
        .map((entry) => entry.replace(/^\.\//u, ""))
        .filter(Boolean),
    ),
  );

it.layer(NodeServices.layer)("Yoyo package", (it) => {
  it.effect.each([true, false])(
    "YK-01 archives only release files with their expected modes, licenses and manifest (notice: %s)",
    (hasNotice) =>
      Effect.gen(function* () {
        const { root, input } = yield* fixture();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const notice = path.join(root, "NOTICE.md");
        if (hasNotice) yield* fs.writeFileString(notice, noticeFile.contents);
        const released = {
          ...archiveFiles,
          ...(hasNotice ? { "NOTICE.md": noticeFile } : {}),
        };
        const result = yield* buildPackage({ ...input, notice: hasNotice ? notice : undefined });
        const expected = manifest(input);
        expect(result).toMatchObject({
          archive: path.join(input.outDir, `yoyo-t3-frontend-${input.appVersion}.tar.gz`),
          id: expected.id,
        });
        const bytes = yield* fs.readFile(result.archive);
        expect(result.bytes).toBe(bytes.byteLength);
        expect(result.sha256).toBe(hash(bytes));

        const entries = yield* archiveEntries(result.archive);
        const paths = [...Object.keys(released), manifestPath].sort();
        expect(entries.filter((entry) => !entry.endsWith("/"))).toEqual(paths);
        expect(entries).toEqual([...new Set(entries)].sort());
        const directories = new Set(
          paths.flatMap((name) =>
            name
              .split("/")
              .slice(0, -1)
              .map((_, depth, parts) => parts.slice(0, depth + 1).join("/") + "/"),
          ),
        );
        expect(
          entries.filter((entry) => entry.endsWith("/")).every((entry) => directories.has(entry)),
        ).toBe(true);

        const unpacked = path.join(root, "unpacked");
        yield* fs.makeDirectory(unpacked);
        yield* tar("-xzf", result.archive, "-C", unpacked);
        for (const [name, value] of Object.entries(released)) {
          const destination = path.join(unpacked, name);
          expect(yield* fs.readFileString(destination)).toBe(value.contents);
          expect((yield* fs.stat(destination)).mode & 0o777).toBe(Number.parseInt(value.mode, 8));
        }
        expect(JSON.parse(yield* fs.readFileString(path.join(unpacked, manifestPath)))).toEqual(
          expected,
        );
        yield* checkPackage({ folder: unpacked, privatePaths: input.privatePaths });
      }),
  );

  it.effect.each(["changed digest", "changed content"] as const)(
    "YK-02 refuses a snapshot with $0",
    (change) =>
      Effect.gen(function* () {
        const { input, git, yoyoRepository } = yield* fixture();
        let lock = { ...input.lock, digest: "0".repeat(64) };
        if (change === "changed content") {
          yield* writeFiles(yoyoRepository, { LICENSE: file("Changed snapshot license\n") });
          yield* git("commit", "-am", "Change the fixture content");
          lock = { ...input.lock, commit: (yield* git("rev-parse", "HEAD")).trim() };
        }
        const result = yield* Effect.result(buildPackage({ ...input, lock }));
        expect(result).toMatchObject({ _tag: "Failure", failure: { reason: "snapshot_changed" } });
      }),
  );

  it.effect.each([
    "source_map",
    "live_endpoint_file",
    "omitted_file",
    "private_path",
    "symlink",
    "special_file",
    "file_missing",
    "contract_mismatch",
    "archive_too_large",
  ] as const)("YK-03 fails by name for %s", (reason) =>
    Effect.gen(function* () {
      const { root, input } = yield* fixture();
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staged = path.join(root, "staged");
      yield* writeFiles(staged, {
        ...archiveFiles,
        [manifestPath]: file(JSON.stringify(manifest(input))),
      });
      const target = (name: string) => path.join(staged, name);
      switch (reason) {
        case "source_map":
          yield* fs.writeFileString(target("assets/index.js.map"), "{}");
          break;
        case "live_endpoint_file":
          yield* fs.writeFileString(target("yoyo-companion.json"), "{}");
          break;
        case "omitted_file":
          yield* fs.writeFileString(target("t3ext-manifest.json"), "{}");
          break;
        case "private_path":
          yield* fs.writeFileString(
            target("yoyo-package/companion.mjs"),
            "/* /home/package-builder/private/ */",
          );
          break;
        case "symlink":
          yield* fs.symlink("index.html", target("symlink.html"));
          break;
        case "special_file": {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          expect(
            Number(yield* spawner.exitCode(ChildProcess.make("mkfifo", [target("pipe")]))),
          ).toBe(0);
          break;
        }
        case "file_missing":
          yield* fs.remove(target("index.html"));
          break;
        case "contract_mismatch":
          yield* fs.writeFileString(
            target("yoyo-package/yoyo/plugins/t3-workflow/nativebridge/__init__.py"),
            "CONTRACT = 2\n",
          );
          break;
        case "archive_too_large":
          break;
      }
      if (reason === "archive_too_large") {
        const result = yield* Effect.result(buildPackage({ ...input, maxBytes: 1 }));
        expect(result).toMatchObject({ _tag: "Failure", failure: { reason } });
      } else {
        const result = yield* Effect.result(
          checkPackage({ folder: staged, privatePaths: input.privatePaths }),
        );
        expect(result).toMatchObject({ _tag: "Failure", failure: { reason } });
      }
    }),
  );

  it.effect("YK-04 produces byte-identical archives and identical manifests in two builds", () =>
    Effect.gen(function* () {
      const { root, input } = yield* fixture();
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const first = yield* buildPackage(input);
      yield* fs.utimes(path.join(input.webDist, "index.html"), 1, 1);
      const output = path.join(root, "second");
      const second = yield* buildPackage({ ...input, outDir: output });
      expect(first.archive).toBe(
        path.join(input.outDir, `yoyo-t3-frontend-${input.appVersion}.tar.gz`),
      );
      expect(second.archive).toBe(path.join(output, `yoyo-t3-frontend-${input.appVersion}.tar.gz`));
      expect(second.id).toBe(first.id);
      expect(second.sha256).toBe(first.sha256);
      expect(yield* fs.readFile(second.archive)).toEqual(yield* fs.readFile(first.archive));
      expect(yield* archiveEntries(second.archive)).toEqual(yield* archiveEntries(first.archive));
      expect(yield* tar("-xOzf", second.archive, manifestPath)).toEqual(
        yield* tar("-xOzf", first.archive, manifestPath),
      );
    }),
  );
});
