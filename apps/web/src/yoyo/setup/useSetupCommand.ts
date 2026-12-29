import { useState } from "react";

import type { SetupCommand } from "./setupCommand";

/** The command for this Mac. Null until it is known, and while it is not needed. */
export function useSetupCommand(_isNeeded: boolean): SetupCommand | null {
  const [command] = useState<SetupCommand | null>(null);
  return command;
}
