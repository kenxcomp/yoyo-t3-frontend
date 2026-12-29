import { useAtomValue } from "@effect/atom-react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { useServerConfigs } from "../state/entities";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { isYoyoSupported } from "./support";

export function useYoyoSupported(): boolean {
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const serverConfigs = useServerConfigs();
  const config = localEnvironmentId === null ? undefined : serverConfigs.get(localEnvironmentId);
  return isYoyoSupported({
    hasDesktopBridge: window.desktopBridge !== undefined,
    isMac: isMacPlatform(navigator.platform),
    localServerVersion: config?.environment.serverVersion ?? null,
  });
}
