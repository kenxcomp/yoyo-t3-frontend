import * as Schema from "effect/Schema";

import { sha256Hex } from "../sha256.ts";

/** Beside `index.html` in the frontend folder. `/yoyo` is the route of the page, so not that name. */
export const PAYLOAD_FOLDER = "yoyo-package";
export const MANIFEST_FILE_NAME = "manifest.json";
export const SETUP_FILE_NAME = "setup";
export const BUNDLE_FILE_NAME = "companion.mjs";
/** The pinned Yoyo, with `plugins/` and its licence. */
export const YOYO_FOLDER = "yoyo";
export const YOYO_PLUGINS = ["t3-workflow", "t3-tri-plan", "t3-cr-loop"] as const;
export type YoyoPlugin = (typeof YOYO_PLUGINS)[number];

const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
/** Relative, with `/`, and without a part that leads out. */
const PayloadPath = Schema.String.check(
  Schema.isPattern(/^(?!\/)(?!(?:.*\/)?\.{1,2}(?:\/|$))[^\0\\]+$/u),
);

export const PayloadFile = Schema.Struct({
  path: PayloadPath,
  mode: Schema.Literals(["0644", "0755"]),
  sha256: Sha256,
});
export type PayloadFile = typeof PayloadFile.Type;

/** Lists every file of the payload except itself, sorted by path. */
export const PayloadManifest = Schema.Struct({
  schema: Schema.Literal(1),
  id: Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/u)),
  appVersion: Schema.String,
  frontendCommit: Schema.String,
  yoyoCommit: Schema.String,
  helper: Schema.Int,
  files: Schema.Array(PayloadFile),
});
export type PayloadManifest = typeof PayloadManifest.Type;

export const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(PayloadManifest));
export const encodeManifest = Schema.encodeSync(Schema.fromJsonString(PayloadManifest));

export const sortFiles = (files: ReadonlyArray<PayloadFile>): ReadonlyArray<PayloadFile> =>
  files.toSorted((left, right) => (left.path < right.path ? -1 : 1));

/** SHA-256 over the sorted lines `<mode> <sha256> <path>`. */
export const digestFiles = (files: ReadonlyArray<PayloadFile>): string =>
  sha256Hex(
    sortFiles(files)
      .map(({ mode, sha256, path }) => `${mode} ${sha256} ${path}\n`)
      .join(""),
  );

/** Equal content has an equal ID. */
export const payloadId = (files: ReadonlyArray<PayloadFile>): string =>
  digestFiles(files).slice(0, 16);
