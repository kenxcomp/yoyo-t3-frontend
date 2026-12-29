import * as Schema from "effect/Schema";

const UPDATE_YOYO =
  "Update it the way you installed it, then run this command again. Nothing was changed.";

const SENTENCES = {
  not_macos: () => "Yoyo needs macOS.",
  run_as_root: () => "Run this command as your own user, without sudo.",
  node_unsuitable: (subject: string) =>
    `Yoyo needs Node 22.16, 23.11, 24.10 or newer, and this is Node ${subject}.`,
  git_missing: () =>
    "Yoyo needs Git. Run xcode-select --install or install Git with Homebrew, then run this command again.",
  python_missing: () =>
    "Yoyo needs Python 3.9 or newer. Run xcode-select --install or install Python with Homebrew, then run this command again.",
  python_unsuitable: (subject: string) =>
    `Yoyo needs Python 3.9 or newer, and ${subject} is not one.`,
  payload_damaged: () =>
    "This copy of the Yoyo frontend is incomplete. Install the frontend again, then run this command again.",
  foreign_file: (subject: string) =>
    `${subject} was not made by this program, so nothing was changed. Move it away, then run this command again.`,
  skill_folder_unusable: (subject: string) =>
    `The skill folder ${subject} can't be used, because it leads nowhere. Nothing was changed.`,
  yoyo_too_old: (subject: string) =>
    `The Yoyo in ${subject} is too old for this frontend. ${UPDATE_YOYO}`,
  yoyo_other_contract: (subject: string) =>
    `The Yoyo in ${subject} and this frontend have different versions. Update both, then run this command again. Nothing was changed.`,
  yoyo_incomplete: (subject: string) => `The Yoyo in ${subject} is not complete. ${UPDATE_YOYO}`,
  yoyo_mixed: (subject: string) =>
    `${subject} has a skill of another Yoyo beside the ones of this frontend. Remove one of them, then run this command again. Nothing was changed.`,
  hooks_in_use: (subject: string) =>
    `${subject} uses hooks of this Yoyo. Remove these hooks first, then run this command again. Nothing was changed.`,
  already_running: () =>
    "Another setup is running. Wait until it has ended, then run this command again.",
  not_installed: () => "Yoyo is not installed.",
  skills_failed: () =>
    "The Yoyo skills could not be installed. Everything is as it was before this command.",
  launch_failed: () =>
    "macOS could not start the Yoyo helper. Everything is as it was before this command.",
  file_error: (subject: string) => `${subject} could not be changed.`,
} satisfies Record<string, (subject: string) => string>;

export type SetupErrorReason = keyof typeof SENTENCES;

/** Its message is the sentence for the user. `subject` is a path or a version. */
export class SetupError extends Schema.TaggedError<SetupError>()("SetupError", {
  reason: Schema.Literals(Object.keys(SENTENCES) as ReadonlyArray<SetupErrorReason>),
  subject: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return SENTENCES[this.reason](this.subject ?? "");
  }
}
