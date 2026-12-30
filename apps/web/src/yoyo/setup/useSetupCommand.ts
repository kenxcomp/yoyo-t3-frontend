import { useAtomValue } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectReadFileInput } from "@t3tools/contracts/project";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useServerConfigs } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { projectEnvironment } from "../../state/projects";
import { type SetupCommand, toSetupCommand } from "./setupCommand";
import { readSetupFacts } from "./setupFacts";

const READ_LIMIT_MS = 10_000;

/** The failure is not reported, because it names paths of the user. */
const readLocalFile = (environmentId: EnvironmentId) => async (input: ProjectReadFileInput) => {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({ environmentId, input }),
    {
      refresh: true,
      reportFailure: false,
      reportDefect: false,
      signal: AbortSignal.timeout(READ_LIMIT_MS),
    },
  );
  if (result._tag === "Failure") throw new Error("The file can't be read.");
  return result.value;
};

/** The command for this Mac. Null until it is known, and while it is not needed. */
export function useSetupCommand(isNeeded: boolean): SetupCommand | null {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const serverConfigs = useServerConfigs();
  const server = environmentId === null ? undefined : serverConfigs.get(environmentId);
  // The rest of the configuration changes often, and none of it matters here.
  const cwd = server?.cwd;
  const homeDirectory = server?.homeDirectory;
  const keybindingsConfigPath = server?.keybindingsConfigPath;
  const [command, setCommand] = useState<SetupCommand | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the files are read from the server once the page needs them
  useEffect(() => {
    if (!isNeeded || environmentId === null) return;
    if (cwd === undefined || keybindingsConfigPath === undefined) return;
    let isCurrent = true;
    const home = homeDirectory === undefined ? {} : { homeDirectory };
    void readSetupFacts({
      server: { cwd, keybindingsConfigPath, ...home },
      readFile: readLocalFile(environmentId),
    }).then((facts) => {
      if (isCurrent) setCommand(toSetupCommand(facts));
    });
    return () => {
      isCurrent = false;
    };
  }, [isNeeded, environmentId, cwd, homeDirectory, keybindingsConfigPath]);

  return isNeeded ? command : null;
}
