import type { SetupCommand } from "../setup/setupCommand";

export type SetupCause =
  /** No helper answers, and this window was not connected yet. */
  "first_use" | "helper_outdated" | "contract_unsupported" | "bridge_missing";

/** The page while Yoyo has to be installed or updated: one command to copy. */
export function SetupState(_props: {
  readonly cause: SetupCause;
  readonly command: SetupCommand | null;
  readonly reconnect: () => void;
  readonly backToApp: () => void;
}) {
  return null;
}
