import type { InstallReport, SetupStatus, UninstallReport } from "./Setup.ts";

/** What the commands print. One line for each entry. */
export const installSummary = (_report: InstallReport): ReadonlyArray<string> => [];
export const uninstallSummary = (_report: UninstallReport): ReadonlyArray<string> => [];
export const statusSummary = (_status: SetupStatus): ReadonlyArray<string> => [];
