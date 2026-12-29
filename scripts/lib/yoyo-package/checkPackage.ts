import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { PAYLOAD_FOLDER } from "../../../apps/yoyo-companion/src/setup/payload.ts";
import { BRIDGE_CONTRACT_VERSION } from "../../../packages/yoyo-link/src/bridge.ts";
import { findFiles } from "./findFiles.ts";
import {
  BRIDGE_CONTRACT_FILE,
  omissionReason,
  readBridgeContract,
  REQUIRED_FILES,
  YOYO_PATH,
} from "./layout.ts";
import { PackageError } from "./PackageError.ts";

const NEUTRAL_NAMES = new Set(["you", "name", "user", "USER", "me", "example"]);
/** Placeholders such as `<name>`, `$USER`, `...` or a pattern are no names. */
const HOME_FOLDER = /\/(?:Users|home)\/(?!\.+\/)([^/\s\0<>$%{}()[\]*?|\\"'`:;,]+)\//gu;

const namesPersonalHome = (text: string) => {
  for (const [, name = ""] of text.matchAll(HOME_FOLDER)) {
    if (!NEUTRAL_NAMES.has(name)) return true;
  }
  return false;
};

/** Also finds the folder itself, but not a longer name that begins alike. */
const namesFolder = (bytes: Buffer, folder: string) => {
  const length = Buffer.byteLength(folder);
  for (let at = bytes.indexOf(folder); at !== -1; at = bytes.indexOf(folder, at + 1)) {
    if (!/[A-Za-z0-9_-]/u.test(String.fromCharCode(bytes[at + length] ?? 0))) return true;
  }
  return false;
};

/** Refuses a staged folder that has anything which must not be released, or lacks what is needed. */
export const checkPackage: (input: {
  readonly folder: string;
  /** Folders of the builder that no file may name. */
  readonly privatePaths: ReadonlyArray<string>;
}) => Effect.Effect<void, PackageError, FileSystem.FileSystem | Path.Path> = Effect.fn(
  "YoyoPackage.checkPackage",
)(function* (input) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* findFiles(input.folder);
  for (const file of files) {
    const reason = omissionReason(file);
    if (reason !== undefined) return yield* new PackageError({ reason, subject: file });
  }
  const present = new Set(files);
  for (const file of REQUIRED_FILES) {
    if (!present.has(file)) {
      return yield* new PackageError({ reason: "file_missing", subject: file });
    }
  }

  const privatePaths = input.privatePaths
    .map((folder) => folder.replace(/\/+$/u, ""))
    .filter((folder) => folder !== "");
  const contractFile = `${YOYO_PATH}/${BRIDGE_CONTRACT_FILE}`;
  for (const file of files) {
    const content = yield* fs
      .readFile(path.join(input.folder, file))
      .pipe(
        Effect.mapError(
          (cause) => new PackageError({ reason: "file_error", subject: file, cause }),
        ),
      );
    const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
    if (
      privatePaths.some((folder) => namesFolder(bytes, folder)) ||
      (file.startsWith(`${PAYLOAD_FOLDER}/`) && namesPersonalHome(bytes.toString("latin1")))
    ) {
      return yield* new PackageError({ reason: "private_path", subject: file });
    }
    if (
      file === contractFile &&
      readBridgeContract(bytes.toString("utf8")) !== BRIDGE_CONTRACT_VERSION
    ) {
      return yield* new PackageError({ reason: "contract_mismatch", subject: file });
    }
  }
});
