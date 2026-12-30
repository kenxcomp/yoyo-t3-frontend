import type { ProjectReadFileInput } from "@t3tools/contracts/project";
import { it as effectIt } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, it, vi } from "vite-plus/test";

import { toSetupCommand, type SetupFacts } from "./setupCommand";
import { readSetupFacts } from "./setupFacts";

const facts: SetupFacts = {
  home: "/Users/example",
  stateFolder: "/Users/example/.t3/userdata",
  frontendFolder: "/Users/example/releases/yoyo",
  hasSetup: true,
};
const unusual = "/Volumes/team builds/it's \\ here; $HOME";
const quoted = "'/Volumes/team builds/it'\\''s '\\\\' here; $HOME/yoyo-package/setup'";

it.each([
  [null, { kind: "default", command: "sh ~/.t3-extensions/active/yoyo-package/setup install" }],
  [
    { ...facts, frontendFolder: null, stateFolder: "/tmp/t3/userdata" },
    {
      kind: "default",
      command: "sh ~/.t3-extensions/active/yoyo-package/setup install --t3-home /tmp/t3",
    },
  ],
  [
    facts,
    { kind: "known", command: "sh ~/releases/yoyo/yoyo-package/setup install --t3-home ~/.t3" },
  ],
  [
    { ...facts, frontendFolder: unusual },
    { kind: "known", command: `sh ${quoted} install --t3-home ~/.t3` },
  ],
  [
    { ...facts, stateFolder: "/Volumes/Team T3/userdata" },
    {
      kind: "known",
      command: "sh ~/releases/yoyo/yoyo-package/setup install --t3-home '/Volumes/Team T3'",
    },
  ],
  [
    { ...facts, stateFolder: "/tmp/t3/devdata", frontendFolder: "/opt/frontend" },
    { kind: "known", command: "sh /opt/frontend/yoyo-package/setup install" },
  ],
  [{ ...facts, hasSetup: false }, { kind: "without_setup" }],
  [
    { ...facts, hasSetup: null },
    { kind: "known", command: "sh ~/releases/yoyo/yoyo-package/setup install --t3-home ~/.t3" },
  ],
] as const)("YU-03 builds the command for %j", (input, expected) => {
  expect(toSetupCommand(input)).toEqual(expected);
});

it.each([
  { setting: "absolute", directory: facts.frontendFolder, setup: true },
  { setting: "without setup", directory: facts.frontendFolder, setup: false },
  { setting: "unreadable setup", directory: facts.frontendFolder, setup: null },
  { setting: "unreadable", directory: null, setup: null },
  { setting: "missing", directory: null, setup: null },
  { setting: "relative", directory: null, setup: null },
  { setting: "no home", directory: null, setup: null },
])(
  "YU-03 reads only setup facts when settings are $setting",
  async ({ setting, directory, setup }) => {
    const readFile = vi.fn(async ({ relativePath }: ProjectReadFileInput) => {
      if (relativePath.endsWith("/desktop-settings.json")) {
        if (setting === "unreadable") throw new Error("Denied");
        return {
          contents: JSON.stringify({
            customFrontend:
              setting === "missing"
                ? {}
                : {
                    directory: setting === "relative" ? "relative/path" : directory,
                  },
            other: "not a setup fact",
          }),
        };
      }
      if (setup === null) throw new Error("Denied");
      return { contents: "#!/bin/sh", exists: setup };
    });
    const cwd = "/opt/t3";
    const homeDirectory = setting === "no home" ? undefined : facts.home;
    expect(
      await readSetupFacts({
        server: {
          cwd,
          ...(homeDirectory === undefined ? {} : { homeDirectory }),
          keybindingsConfigPath: `${facts.stateFolder}/keybindings.json`,
        },
        readFile,
      }),
    ).toEqual(
      homeDirectory === undefined ? null : { ...facts, frontendFolder: directory, hasSetup: setup },
    );
    expect(readFile.mock.calls.map(([input]) => input)).toEqual(
      homeDirectory === undefined
        ? []
        : [
            { cwd, relativePath: `${facts.stateFolder}/desktop-settings.json` },
            ...(directory === null
              ? []
              : [{ cwd, relativePath: `${directory}/yoyo-package/setup`, allowMissing: true }]),
          ],
    );
  },
);

effectIt.layer(NodeServices.layer)("YU-03 shell quoting", (it) => {
  it.effect.each(["sh", "bash", "zsh", "fish"])(
    "YU-03 passes one literal setup path through %s",
    (shell) =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const env = { BASH_ENV: "/dev/null", ENV: "/dev/null", ZDOTDIR: "/dev/null" };
        if (shell === "fish") {
          const installed = yield* spawner.exitCode(
            ChildProcess.make("sh", ["-c", "command -v fish >/dev/null"], { env }),
          );
          if (Number(installed) !== 0) return;
        }
        const args = shell === "fish" ? ["--no-config"] : [];
        const result = yield* spawner.string(
          ChildProcess.make(shell, [...args, "-c", `printf '%s\\n' ${quoted}`], { env }),
        );
        expect(result).toBe(`${unusual}/yoyo-package/setup\n`);
      }),
  );
});
