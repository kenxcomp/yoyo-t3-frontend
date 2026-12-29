import type { ProjectReadFileInput, ProjectReadFileResult, ServerConfig } from "@t3tools/contracts";

import type { SetupFacts } from "./setupCommand";

/** Reads only what the command needs. `readFile` is `projects.readFile` of the local server. */
export const readSetupFacts = async (_input: {
  readonly server: Pick<ServerConfig, "cwd" | "homeDirectory" | "keybindingsConfigPath">;
  /** Rejects if the file can't be read. */
  readonly readFile: (
    input: ProjectReadFileInput,
  ) => Promise<Pick<ProjectReadFileResult, "contents" | "exists">>;
}): Promise<SetupFacts | null> => null;
