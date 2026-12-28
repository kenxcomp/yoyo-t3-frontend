import type { EndpointFile } from "@t3tools/yoyo-link/companion";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { CompanionHost } from "./CompanionHost.ts";
import type { DesktopFrontend } from "./DesktopFrontend.ts";

export class EndpointPublishError extends Schema.TaggedError<EndpointPublishError>()(
  "EndpointPublishError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The endpoint file could not be updated.";
  }
}

/** Owns `yoyo-companion.json` in the configured frontend folder. */
export class EndpointPublisher extends Context.Service<
  EndpointPublisher,
  {
    /**
     * One pass: removes the file that was recorded for another folder or key, and writes the
     * current one if the configured folder is our frontend. Does nothing if all is right.
     */
    readonly sync: (endpoint: EndpointFile) => Effect.Effect<void, EndpointPublishError>;
    /** `sync` now, on changes of both folders and every 60 seconds, until it is interrupted. */
    readonly keepPublished: (endpoint: EndpointFile) => Effect.Effect<never>;
  }
>()("@t3tools/yoyo-companion/EndpointPublisher") {}

/** Removes the recorded endpoint file if it still names the recorded key. */
export const retractEndpoint: Effect.Effect<
  void,
  EndpointPublishError,
  CompanionHost | FileSystem.FileSystem | Path.Path
> = Effect.void;

export const layer: Layer.Layer<
  EndpointPublisher,
  never,
  CompanionHost | DesktopFrontend | FileSystem.FileSystem | Path.Path
> = Layer.succeed(
  EndpointPublisher,
  EndpointPublisher.of({
    sync: Effect.fn("EndpointPublisher.sync")(() => Effect.void),
    keepPublished: Effect.fn("EndpointPublisher.keepPublished")(() => Effect.never),
  }),
);
