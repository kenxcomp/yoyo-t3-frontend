import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { CompanionConfig } from "./CompanionConfig.ts";
import { sha256Hex } from "./sha256.ts";

export interface FrontendSelection {
  /** Canonical path of the T3 home. */
  readonly t3Home: string;
  /** The digest that the bridge computes for the same setting. */
  readonly digest: string;
  /** Null for a development server, which has no folder. */
  readonly directory: string | null;
}

export class FrontendSelectionError extends Schema.TaggedError<FrontendSelectionError>()(
  "FrontendSelectionError",
  {
    reason: Schema.Literals(["not_configured", "unreadable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "not_configured"
      ? "No custom frontend is selected in T3 Code."
      : "The desktop settings of T3 Code cannot be read.";
  }
}

/** The `customFrontend` choice in T3's desktop settings. It is read again on every call. */
export class DesktopFrontend extends Context.Service<
  DesktopFrontend,
  { readonly read: Effect.Effect<FrontendSelection, FrontendSelectionError> }
>()("@t3tools/yoyo-companion/DesktopFrontend") {}

const sortKeys = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, item]) => [key, sortKeys(item)]),
  );
};

/** SHA-256 in hex of the JSON with sorted keys, without spaces and without ASCII escapes. */
export const frontendDigest = (customFrontend: Schema.Json): string =>
  sha256Hex(JSON.stringify(sortKeys(customFrontend)));

const SETTINGS_LIMIT_BYTES = 1024 * 1024;
export const DESKTOP_SETTINGS_FILE_NAME = "desktop-settings.json";
export const settingsFolder = (t3Home: string, path: Path.Path) => path.join(t3Home, "userdata");

const DesktopSettings = Schema.Struct({
  customFrontend: Schema.optional(Schema.NullOr(Schema.Json)),
});
const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(DesktopSettings));
/** The two forms that T3 writes. The bridge accepts no other one either. */
const decodeFrontend = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ directory: Schema.NonEmptyString }),
    Schema.Struct({ server: Schema.NonEmptyString, publicKey: Schema.NonEmptyString }),
  ]),
  { onExcessProperty: "error" },
);

const notConfigured = new FrontendSelectionError({ reason: "not_configured" });
const unreadable = (cause?: unknown) =>
  new FrontendSelectionError({
    reason: "unreadable",
    ...(cause === undefined ? {} : { cause }),
  });

/** The selection below one T3 home. The settings can be a link, as they can for T3. */
export const readFrontendSelection = Effect.fn("DesktopFrontend.read")(
  function* (home: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const t3Home = yield* fileSystem.realPath(home);
    const file = path.join(settingsFolder(t3Home, path), DESKTOP_SETTINGS_FILE_NAME);
    const info = yield* fileSystem.stat(file);
    if (info.type !== "File" || Number(info.size) > SETTINGS_LIMIT_BYTES)
      return yield* unreadable();
    const settings = yield* fileSystem
      .readFileString(file)
      .pipe(Effect.flatMap(decodeSettings), Effect.mapError(unreadable));
    const value = settings.customFrontend ?? null;
    if (value === null) return yield* notConfigured;
    const frontend = yield* decodeFrontend(value).pipe(Effect.mapError(unreadable));
    return {
      t3Home,
      digest: frontendDigest(value),
      directory: "directory" in frontend ? frontend.directory : null,
    } satisfies FrontendSelection;
  },
  Effect.catchTags({
    PlatformError: (error) =>
      Effect.fail(error.reason._tag === "NotFound" ? notConfigured : unreadable(error)),
  }),
);

const make = Effect.gen(function* () {
  const config = yield* CompanionConfig;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  return DesktopFrontend.of({
    read: readFrontendSelection(config.t3Home).pipe(Effect.provideContext(services)),
  });
});

export const layer: Layer.Layer<
  DesktopFrontend,
  never,
  CompanionConfig | FileSystem.FileSystem | Path.Path
> = Layer.effect(DesktopFrontend, make);
