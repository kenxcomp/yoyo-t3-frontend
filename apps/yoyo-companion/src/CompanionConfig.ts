import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { CompanionHost } from "./CompanionHost.ts";
import { readOwnFile } from "./files.ts";
import { installedPaths } from "./installedPaths.ts";

/** Content of the installed `config.json`. All paths are absolute. */
export const CompanionSettings = Schema.Struct({
  bridge: Schema.String,
  python: Schema.String,
  t3Home: Schema.String,
});
export type CompanionSettings = typeof CompanionSettings.Type;

export class CompanionConfig extends Context.Service<CompanionConfig, CompanionSettings>()(
  "@t3tools/yoyo-companion/CompanionConfig",
) {}

const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(CompanionSettings));
export const encodeSettings = Schema.encodeSync(Schema.fromJsonString(CompanionSettings));

export class CompanionConfigError extends Schema.TaggedError<CompanionConfigError>()(
  "CompanionConfigError",
  { reason: Schema.Literals(["missing", "damaged"]), cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.reason === "missing"
      ? "The companion is not installed."
      : "The installed config.json cannot be read.";
  }
}

const damaged = (cause: unknown) => new CompanionConfigError({ reason: "damaged", cause });

export const readInstalledSettings = Effect.fn("CompanionConfig.read")(function* () {
  const host = yield* CompanionHost;
  const paths = installedPaths(host, yield* Path.Path);
  const text = yield* readOwnFile(paths.config, { maxBytes: 64 * 1024 }).pipe(
    Effect.mapError(damaged),
  );
  if (text === null) return yield* new CompanionConfigError({ reason: "missing" });
  return yield* decodeSettings(text).pipe(Effect.mapError(damaged));
});

/** The settings that `install` wrote. */
export const layer = Layer.effect(CompanionConfig, readInstalledSettings());
