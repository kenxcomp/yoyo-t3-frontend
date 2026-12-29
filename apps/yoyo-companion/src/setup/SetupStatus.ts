import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { readFrontendSelection } from "../DesktopFrontend.ts";
import { isFrontendFolder } from "../EndpointPublisher.ts";
import { isFileAt } from "../files.ts";
import { launchAgentNode } from "../launchAgent.ts";
import { LaunchControl } from "../LaunchControl.ts";
import { findYoyo } from "./findYoyo.ts";
import { readInstalledAgent } from "./ownership.ts";
import { PAYLOAD_FOLDER } from "./payload.ts";
import { readManifest } from "./payloadFiles.ts";
import { requireUserOnMac } from "./Requirements.ts";
import type { SetupStatus } from "./Setup.ts";
import { SetupError } from "./SetupError.ts";
import { configuredT3Home } from "./t3Home.ts";

/** Looks at everything and changes nothing. */
export const readStatus = Effect.fn("SetupStatus.read")(function* () {
  yield* requireUserOnMac;
  const path = yield* Path.Path;
  const launch = yield* LaunchControl;
  // A launch agent of somebody else at our place is none of ours.
  const agent = yield* readInstalledAgent().pipe(Effect.orElseSucceed(() => null));
  const version = agent?.version ?? null;
  const node = agent === null ? null : launchAgentNode(agent.plist);
  const loaded = yield* launch.isLoaded.pipe(
    Effect.mapError((cause) => new SetupError({ reason: "launch_failed", cause })),
  );

  const directory = yield* readFrontendSelection(yield* configuredT3Home(version)).pipe(
    Effect.map((selection) => selection.directory),
    Effect.orElseSucceed(() => null),
  );
  const isSelected = directory !== null && (yield* isFrontendFolder(directory));
  const payload = isSelected ? yield* readManifest(path.join(directory, PAYLOAD_FOLDER)) : null;
  return {
    version,
    loaded,
    nodeFound: node !== null && (yield* isFileAt(node)),
    yoyo: yield* findYoyo,
    frontendSelected: isSelected,
    frontendIsSame: payload === null ? null : payload.manifest.id === version,
  } satisfies SetupStatus;
});
