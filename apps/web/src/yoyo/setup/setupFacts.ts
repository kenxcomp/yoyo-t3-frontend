import type { ProjectReadFileInput, ProjectReadFileResult } from "@t3tools/contracts/project";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { SETUP_PROGRAM, type SetupFacts } from "./setupCommand";

/** The one setting that is needed. Decoding drops everything else in the file. */
const DesktopSettings = Schema.fromJsonString(
  Schema.Struct({
    customFrontend: Schema.Struct({
      directory: Schema.String.check(Schema.isStartingWith("/")),
    }),
  }),
);
const decodeSettings = Schema.decodeUnknownOption(DesktopSettings);

/** Reads only what the command needs. `readFile` is `projects.readFile` of the local server. */
export const readSetupFacts = async (input: {
  readonly server: Pick<ServerConfig, "cwd" | "homeDirectory" | "keybindingsConfigPath">;
  /** Rejects if the file can't be read. */
  readonly readFile: (
    input: ProjectReadFileInput,
  ) => Promise<Pick<ProjectReadFileResult, "contents" | "exists">>;
}): Promise<SetupFacts | null> => {
  const { cwd, homeDirectory: home, keybindingsConfigPath } = input.server;
  if (home === undefined || home === "") return null;
  const stateFolder = keybindingsConfigPath.replace(/\/+[^/]*$/u, "");
  const read = (relativePath: string, options?: { readonly allowMissing: true }) =>
    input.readFile({ cwd, relativePath, ...options }).catch(() => null);

  const settings = await read(`${stateFolder}/desktop-settings.json`);
  const frontendFolder = Option.match(decodeSettings(settings?.contents), {
    onNone: () => null,
    onSome: ({ customFrontend }) => customFrontend.directory,
  });
  if (frontendFolder === null) return { home, stateFolder, frontendFolder, hasSetup: null };

  const program = `${frontendFolder.replace(/\/+$/u, "")}/${SETUP_PROGRAM}`;
  const setup = await read(program, { allowMissing: true });
  return {
    home,
    stateFolder,
    frontendFolder,
    hasSetup: setup === null ? null : setup.exists !== false,
  };
};
