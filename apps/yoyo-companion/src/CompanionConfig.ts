import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { CompanionHost } from "./CompanionHost.ts";
import { readOwnFile, SMALL_FILE } from "./files.ts";

export const CONFIG_FILE_NAME = "config.json";

/**
 * Content of the `config.json` beside an installed program. All paths are absolute. Each version has
 * its own, so an old program never reads one of a newer form.
 */
export const CompanionSettings = Schema.Struct({
  python: Schema.String,
  t3Home: Schema.String,
});
export type CompanionSettings = typeof CompanionSettings.Type;

export class CompanionConfig extends Context.Service<CompanionConfig, CompanionSettings>()(
  "@t3tools/yoyo-companion/CompanionConfig",
) {}

const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(CompanionSettings));
export const encodeSettings = Schema.encodeSync(Schema.fromJsonString(CompanionSettings));

const AbsolutePath = Schema.String.check(Schema.isStartingWith("/"));
const OwnSettings = Schema.Struct({ python: AbsolutePath, t3Home: AbsolutePath });
const proofOf = <S extends Schema.Decoder<unknown>>(kind: S) => {
  // Without the option a file with a note that somebody added would count as ours.
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(kind), {
    onExcessProperty: "error",
  });
  return { isOurs: (text: string) => Option.isSome(decode(text)), ...SMALL_FILE };
};
export const OWN_SETTINGS = proofOf(OwnSettings);
/** The setup by hand also wrote where its bridge copy is. */
export const MANUAL_SETTINGS = proofOf(
  Schema.Struct({
    ...OwnSettings.fields,
    bridge: AbsolutePath.check(Schema.isEndingWith("/scripts/t3-native-bridge.py")),
  }),
);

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

export const readSettingsAt = Effect.fn("CompanionConfig.readAt")(function* (file: string) {
  const text = yield* readOwnFile(file, SMALL_FILE).pipe(Effect.mapError(damaged));
  if (text === null) return yield* new CompanionConfigError({ reason: "missing" });
  return yield* decodeSettings(text).pipe(Effect.mapError(damaged));
});

/** The settings of the version to which this program belongs. */
export const readInstalledSettings = Effect.fn("CompanionConfig.read")(function* () {
  const { bundlePath } = yield* CompanionHost;
  const path = yield* Path.Path;
  return yield* readSettingsAt(path.join(path.dirname(bundlePath), CONFIG_FILE_NAME));
});

/** The settings that `install` wrote. */
export const layer = Layer.effect(CompanionConfig, readInstalledSettings());
