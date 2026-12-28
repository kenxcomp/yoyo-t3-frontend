import { useAtomValue } from "@effect/atom-react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentServerConfigsAtom } from "../state/server";
import { isYoyoSupported } from "./support";

export function useYoyoSupported(): boolean {
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const config = localEnvironmentId === null ? undefined : serverConfigs.get(localEnvironmentId);
  return isYoyoSupported({
    hasDesktopBridge: window.desktopBridge !== undefined,
    isMac: isMacPlatform(navigator.platform),
    localServerVersion: config?.environment.serverVersion ?? null,
  });
}
