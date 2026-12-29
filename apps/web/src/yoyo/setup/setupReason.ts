import type { OfflineReason, YoyoSessionState } from "../connection/model";

/** The setup program solves these. A missing helper is one of them only at the first use. */
export type SetupReason = "helper_outdated" | "contract_unsupported" | "bridge_missing";

export const isSetupReason = (reason: OfflineReason): reason is SetupReason =>
  reason === "helper_outdated" || reason === "contract_unsupported" || reason === "bridge_missing";

/** Whether the page shows the command for the Terminal app. */
export const showsSetupCommand = (state: YoyoSessionState): boolean =>
  state.status === "offline" &&
  (state.reason === "companion_missing" || isSetupReason(state.reason));
