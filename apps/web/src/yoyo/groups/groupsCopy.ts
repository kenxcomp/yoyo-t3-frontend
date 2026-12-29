import { msg, type Msg } from "gt-react";

/** The sentences that the bridge itself writes. The recorded reason of a hold stays as it is. */
const REASON_TEXTS: ReadonlyMap<string, string> = new Map(
  [
    msg("A decision of the user is open."),
    msg("A command waits for the Dispatcher."),
    msg("A command is on hold."),
    msg("The cleanup was requested and is not finished."),
    msg("A result is being handed over."),
    msg("The Worker is running."),
    msg("The task is settled."),
    msg("The task is finished."),
    msg("No record shows the current state."),
    msg("The record of this task is damaged."),
  ].map((text) => [text, text]),
);

export const reasonText = (text: string): string => REASON_TEXTS.get(text) ?? text;

const CANT_YET = msg("It can't be wrapped up yet.");
const WRAP_UP_REASONS: Partial<Record<string, string>> = {
  remote_task: msg("It ran on another machine."),
  worktree_missing: msg("Its folder is gone."),
  inputs_unreadable: msg("Its records can't be read."),
};

/** Why a finished task can't be wrapped up, from the code of its owner. */
export const notSettledText = (code: string | null): string =>
  WRAP_UP_REASONS[code ?? ""] ?? CANT_YET;

export const STAGE_LABELS: ReadonlyArray<string | Msg> = [
  msg({ context: "stage of a task" })`Plan`,
  msg({ context: "stage of a task" })`Build`,
  msg({ context: "stage of a task" })`Review`,
  msg({ context: "stage of a task" })`Deliver`,
];

export const RUNNING = msg({ context: "state of a task" })`Running`;
export const FINISHED = msg({ context: "state of a task" })`Finished`;
export const NEEDS_YOU = msg({ context: "state of a task" })`Needs you`;
export const UNKNOWN = msg("Unknown");
