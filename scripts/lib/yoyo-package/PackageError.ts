import * as Schema from "effect/Schema";

export const PackageErrorReason = Schema.Literals([
  /** The checkout has changes that no commit names. */
  "checkout_dirty",
  /** `VITE_HTTP_URL` or `VITE_WS_URL` is set. */
  "origin_set",
  "lock_unreadable",
  "snapshot_unavailable",
  /** The digest of the snapshot is not the one of the lock file. */
  "snapshot_changed",
  "contract_mismatch",
  /** A web build, a companion or a part of Yoyo without which the package can't work. */
  "file_missing",
  "symlink",
  "special_file",
  "source_map",
  "live_endpoint_file",
  /** Another file that is left out on purpose, such as a test. */
  "omitted_file",
  "private_path",
  /** A real installer of the staged Yoyo failed. */
  "installer_failed",
  "command_failed",
  "archive_too_large",
  "listing_too_long",
  "file_error",
]);

/** `subject` is a path inside the package, a digest or a program. Never a private path. */
export class PackageError extends Schema.TaggedError<PackageError>()("PackageError", {
  reason: PackageErrorReason,
  subject: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `The package was not built: ${this.reason}${this.subject === undefined ? "" : ` (${this.subject})`}.`;
  }
}
