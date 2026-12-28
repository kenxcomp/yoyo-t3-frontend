import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { CompanionConfig } from "./CompanionConfig.ts";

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

/** SHA-256 in hex of the JSON with sorted keys, without spaces and without ASCII escapes. */
export const frontendDigest = (_customFrontend: Schema.Json): string => "";

export const layer: Layer.Layer<
  DesktopFrontend,
  never,
  CompanionConfig | FileSystem.FileSystem | Path.Path
> = Layer.succeed(
  DesktopFrontend,
  DesktopFrontend.of({
    read: Effect.fail(new FrontendSelectionError({ reason: "not_configured" })),
  }),
);
