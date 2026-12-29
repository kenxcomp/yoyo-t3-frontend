import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { PayloadFile } from "../../../apps/yoyo-companion/src/setup/payload.ts";
import { createSha256 } from "./digest.ts";
import { PackageError } from "./PackageError.ts";
import { TAR_END, tarHeader, tarPadding } from "./tar.ts";

const isPackageError = Schema.is(PackageError);

/** Writes a `.tar.gz` with one file in memory at a time. The caller removes a rest after a failure. */
export const writeArchive = Effect.fn("YoyoPackage.writeArchive")(function* (input: {
  readonly folder: string;
  readonly files: ReadonlyArray<Pick<PayloadFile, "path" | "mode">>;
  readonly archive: string;
  /** The time of every entry. */
  readonly seconds: number;
  readonly maxBytes: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = Stream.fromIterable(input.files).pipe(
    Stream.flatMap((file) =>
      Stream.fromEffect(fs.readFile(path.join(input.folder, file.path))).pipe(
        Stream.mapError(
          (cause) => new PackageError({ reason: "file_error", subject: file.path, cause }),
        ),
        Stream.flatMap((content) =>
          Stream.make(
            tarHeader({
              path: file.path,
              mode: Number.parseInt(file.mode, 8),
              size: content.length,
              seconds: input.seconds,
            }),
            content,
            tarPadding(content.length),
          ),
        ),
      ),
    ),
    Stream.concat(Stream.make(TAR_END)),
    Stream.filter((chunk) => chunk.length > 0),
    Stream.map((chunk) => new Uint8Array(chunk)),
  );
  const readable = yield* Stream.toReadableStreamEffect(entries);

  const hash = createSha256();
  let bytes = 0;
  yield* Stream.fromReadableStream<Uint8Array, PackageError>({
    evaluate: () => readable.pipeThrough(new CompressionStream("gzip")),
    onError: (cause) =>
      isPackageError(cause) ? cause : new PackageError({ reason: "file_error", cause }),
  }).pipe(
    Stream.tap((chunk) => {
      bytes += chunk.length;
      hash.update(chunk);
      return bytes > input.maxBytes
        ? Effect.fail(
            new PackageError({ reason: "archive_too_large", subject: `over ${input.maxBytes}` }),
          )
        : Effect.void;
    }),
    Stream.run(fs.sink(input.archive)),
    Effect.catchTags({
      PlatformError: (cause) => new PackageError({ reason: "file_error", cause }),
    }),
  );
  return { bytes, sha256: hash.digest("hex") };
});
