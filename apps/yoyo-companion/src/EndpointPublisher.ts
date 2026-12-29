import {
  ENDPOINT_FILE_NAME,
  EndpointFile,
  FRONTEND_APP_ID,
  FRONTEND_MARKER_FILE_NAME,
  FrontendMarker,
} from "@t3tools/yoyo-link/companion";
import { keyThumbprint } from "@t3tools/yoyo-link/pairing";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { readInstalledSettings } from "./CompanionConfig.ts";
import { CompanionHost } from "./CompanionHost.ts";
import { DESKTOP_SETTINGS_FILE_NAME, DesktopFrontend, settingsFolder } from "./DesktopFrontend.ts";
import {
  entryAt,
  FileRefusedError,
  ownershipAt,
  PRIVATE_FILE,
  PRIVATE_FOLDER,
  readOwnFile,
  removeOurs,
  replaceOurs,
  SMALL_FILE,
} from "./files.ts";
import { installedPaths } from "./installedPaths.ts";
import { logEvent } from "./log.ts";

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

/** T3 reads it for the page, and it holds nothing secret. */
const ENDPOINT_FILE_MODE = 0o644;

const PublishedRecord = Schema.Struct({
  path: Schema.String.check(
    Schema.isStartingWith("/"),
    Schema.isEndingWith(`/${ENDPOINT_FILE_NAME}`),
  ),
  /** SHA-256 in Base64url. */
  thumbprint: Schema.String.check(Schema.isPattern(/^[\w-]{43}$/u)),
});
type PublishedRecord = typeof PublishedRecord.Type;
// What somebody added to one of these files would be lost with the next change.
const EXACT = { onExcessProperty: "error" } as const;
const decodeRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(PublishedRecord), EXACT);
const decodeRecordOption = Schema.decodeUnknownOption(
  Schema.fromJsonString(PublishedRecord),
  EXACT,
);
const encodeRecord = Schema.encodeSync(Schema.fromJsonString(PublishedRecord));
const decodeEndpoint = Schema.decodeUnknownOption(Schema.fromJsonString(EndpointFile), EXACT);
const encodeEndpoint = Schema.encodeSync(Schema.fromJsonString(EndpointFile));
const decodeMarker = Schema.decodeUnknownOption(Schema.fromJsonString(FrontendMarker));

/** None if there is no file. Fails for one that is not ours, so that nobody replaces it. */
export const readRecord = Effect.fnUntraced(function* () {
  const host = yield* CompanionHost;
  const path = yield* Path.Path;
  const text = yield* readOwnFile(installedPaths(host, path).published, SMALL_FILE);
  return text === null ? Option.none() : Option.some(yield* decodeRecord(text));
});

/** The endpoint file at the path. Null for anything else, such as a link or a damaged file. */
const readEndpointAt = Effect.fnUntraced(function* (path: string) {
  const text = yield* readOwnFile(path, SMALL_FILE).pipe(Effect.orElseSucceed(() => null));
  return text === null ? null : Option.getOrNull(decodeEndpoint(text));
});

const OWN_RECORD = {
  isOurs: (text: string) => Option.isSome(decodeRecordOption(text)),
  ...SMALL_FILE,
};
/** An endpoint file of a helper. */
export const OWN_ENDPOINT = {
  isOurs: (text: string) => Option.isSome(decodeEndpoint(text)),
  ...SMALL_FILE,
};

/** Only a file that names the recorded key is ours. */
const removeRecorded = Effect.fnUntraced(function* (record: PublishedRecord) {
  const found = yield* readEndpointAt(record.path);
  if (found === null || (yield* keyThumbprint(found.publicKey)) !== record.thumbprint) return;
  const checked = encodeEndpoint(found);
  yield* removeOurs(record.path, {
    isOurs: (text) =>
      Option.exists(decodeEndpoint(text), (endpoint) => encodeEndpoint(endpoint) === checked),
    ...SMALL_FILE,
  });
});

const toPublishError = (cause: unknown) => new EndpointPublishError({ cause });

/** Removes the recorded endpoint file if it still names the recorded key. */
export const retractEndpoint: Effect.Effect<
  void,
  EndpointPublishError,
  CompanionHost | FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const host = yield* CompanionHost;
  const path = yield* Path.Path;
  const record = yield* readRecord();
  if (Option.isSome(record)) yield* removeRecorded(record.value);
  yield* removeOurs(installedPaths(host, path).published, OWN_RECORD);
}).pipe(Effect.mapError(toPublishError), Effect.withSpan("EndpointPublisher.retract"));

/** A real folder with our marker. A link could lead out of what the user selected. */
export const isFrontendFolder = Effect.fnUntraced(function* (directory: string) {
  const path = yield* Path.Path;
  const folder = yield* entryAt(directory).pipe(Effect.orElseSucceed(() => null));
  if (folder?.type !== "Directory") return false;
  const text = yield* readOwnFile(path.join(directory, FRONTEND_MARKER_FILE_NAME), SMALL_FILE).pipe(
    Effect.orElseSucceed(() => null),
  );
  if (text === null) return false;
  const marker = decodeMarker(text);
  return Option.isSome(marker) && marker.value.appId === FRONTEND_APP_ID;
});

const make = Effect.gen(function* () {
  const host = yield* CompanionHost;
  const frontend = yield* DesktopFrontend;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<CompanionHost | FileSystem.FileSystem | Path.Path>();
  const paths = installedPaths(host, path);

  const selectedFolder = frontend.read.pipe(
    Effect.map((selection) => selection.directory),
    // Unreadable settings are no other choice, so that case stays an error.
    Effect.catchIf(
      (error) => error.reason === "not_configured",
      () => Effect.succeed(null),
    ),
  );

  const sync = Effect.fn("EndpointPublisher.sync")(
    function* (endpoint: EndpointFile) {
      const directory = yield* selectedFolder;
      const thumbprint = yield* keyThumbprint(endpoint.publicKey);
      const target =
        directory !== null && (yield* isFrontendFolder(directory))
          ? path.join(directory, ENDPOINT_FILE_NAME)
          : null;
      const record = Option.getOrNull(yield* readRecord());
      const isRecorded = record?.path === target && record?.thumbprint === thumbprint;
      if (record !== null && !isRecorded) {
        yield* removeRecorded(record);
        yield* removeOurs(paths.published, OWN_RECORD);
      }
      if (target === null) return;
      // It stays, and the next run of the setup names it.
      if ((yield* ownershipAt(target, OWN_ENDPOINT)) === "foreign") {
        return yield* new FileRefusedError({ reason: "not_ours" });
      }
      if (!isRecorded) {
        // The record comes first, so that a crash between the two writes leaves no unknown file.
        yield* fileSystem.makeDirectory(paths.support, { recursive: true, mode: PRIVATE_FOLDER });
        yield* replaceOurs(
          paths.published,
          encodeRecord({ path: target, thumbprint }),
          PRIVATE_FILE,
          OWN_RECORD,
        );
      }
      const current = yield* readEndpointAt(target);
      if (current !== null && encodeEndpoint(current) === encodeEndpoint(endpoint)) return;
      yield* replaceOurs(target, encodeEndpoint(endpoint), ENDPOINT_FILE_MODE, OWN_ENDPOINT);
      yield* logEvent("endpoint_published");
    },
    Effect.mapError(toPublishError),
    Effect.provideContext(services),
  );

  /** Ends with the next change of one of the files. Never ends if the folder cannot be watched. */
  const nextChange = Effect.fnUntraced(function* (folder: string, names: ReadonlyArray<string>) {
    yield* fileSystem.watch(folder).pipe(
      Stream.filter((event) => names.includes(path.basename(event.path))),
      Stream.take(1),
      Stream.runDrain,
      Effect.catch(() => Effect.never),
    );
  });

  /** T3 may have no selection yet, and then only the installed settings know its home. */
  const watchedFolders = Effect.fnUntraced(function* () {
    const selection = yield* frontend.read.pipe(Effect.option);
    const t3Home = Option.isSome(selection)
      ? selection.value.t3Home
      : yield* readInstalledSettings().pipe(
          Effect.map((settings) => settings.t3Home),
          Effect.orElseSucceed(() => null),
        );
    const directory = Option.isSome(selection) ? selection.value.directory : null;
    return [
      ...(t3Home === null
        ? []
        : [{ folder: settingsFolder(t3Home, path), names: [DESKTOP_SETTINGS_FILE_NAME] }]),
      ...(directory === null
        ? []
        : [{ folder: directory, names: [ENDPOINT_FILE_NAME, FRONTEND_MARKER_FILE_NAME] }]),
    ];
  }, Effect.provideContext(services));

  const keepPublished = Effect.fn("EndpointPublisher.keepPublished")(function* (
    endpoint: EndpointFile,
  ) {
    let failing = false;
    const pass = sync(endpoint).pipe(
      Effect.match({
        onFailure: () => {
          const isNew = !failing;
          failing = true;
          return isNew;
        },
        onSuccess: () => {
          failing = false;
          return false;
        },
      }),
      Effect.flatMap((isNew) => (isNew ? logEvent("endpoint_failed") : Effect.void)),
    );
    const round = Effect.gen(function* () {
      const folders = yield* watchedFolders();
      const changes = yield* Effect.raceAll([
        Effect.sleep("60 seconds"),
        ...folders.map(({ folder, names }) => nextChange(folder, names)),
      ]).pipe(Effect.forkChild({ startImmediately: true }));
      yield* pass;
      yield* Fiber.join(changes);
    });
    return yield* Effect.forever(round);
  });

  return EndpointPublisher.of({ sync, keepPublished });
});

export const layer: Layer.Layer<
  EndpointPublisher,
  never,
  CompanionHost | DesktopFrontend | FileSystem.FileSystem | Path.Path
> = Layer.effect(EndpointPublisher, make);
