import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The fixture inspects or creates files directly through the OS.
import * as NodePath from "node:path";

import { CompanionConfig } from "../src/CompanionConfig.ts";
import { CompanionHost, LAUNCH_AGENT_PATH } from "../src/CompanionHost.ts";

export const temporaryHome = Effect.fn("TestHome.temporary")(function* (short = false) {
  const root = yield* Effect.acquireRelease(
    Effect.promise(() => NodeFSP.mkdtemp("/tmp/yc-")),
    (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
  );
  const shortSocketRoot = yield* Effect.promise(() => NodeFSP.realpath(root));
  const home = short ? NodePath.join(shortSocketRoot, "long-home-".repeat(8)) : shortSocketRoot;
  const t3Home = NodePath.join(home, ".t3");
  const userdata = NodePath.join(t3Home, "userdata");
  const frontend = NodePath.join(home, "frontend");
  const python = NodePath.join(home, "python3");
  const bundlePath = NodePath.join(home, "bundle.mjs");
  const uid = process.getuid?.() ?? 0;
  const support = NodePath.join(home, "Library/Application Support/Yoyo T3 Companion");
  const plist = NodePath.join(home, "Library/LaunchAgents/com.yoyo.t3-companion.plist");
  const logDirectory = NodePath.join(home, "Library/Logs/Yoyo T3 Companion");

  const select = (directory: string) =>
    Effect.promise(() =>
      NodeFSP.writeFile(
        NodePath.join(userdata, "desktop-settings.json"),
        // oxlint-disable-next-line effecttsgo/global-json-in-effect -- The wire fixture contains only JSON data.
        JSON.stringify({ customFrontend: { directory } }),
      ),
    );
  const mark = (directory: string, appId = "yoyo-t3-frontend") =>
    Effect.promise(async () => {
      await NodeFSP.mkdir(directory, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(directory, "yoyo-frontend.json"),
        // oxlint-disable-next-line effecttsgo/global-json-in-effect -- The marker fixture contains only JSON data.
        JSON.stringify({ appId }),
      );
    });
  yield* Effect.promise(async () => {
    await NodeFSP.mkdir(userdata, { recursive: true });
    await NodeFSP.writeFile(python, "#!/bin/sh\n", { mode: 0o700 });
    await NodeFSP.writeFile(bundlePath, "export {};\n");
  });
  yield* mark(frontend);
  yield* select(frontend);
  const host = {
    platform: "darwin",
    home,
    uid,
    nodePath: process.execPath,
    nodeVersion: process.versions.node,
    nodeAliases: [],
    bundlePath,
    pid: process.pid,
    isProcessRunning: () => true,
    t3HomeVariable: null,
    toolFolders: LAUNCH_AGENT_PATH.split(":"),
    systemTools: "/usr/bin",
    xcodeSelect: "/usr/bin/xcode-select",
    bridgeEndLimitMs: 45_000,
    shortSocketRoot,
  } satisfies CompanionHost["Service"];
  const config = { python, t3Home };
  const layer = Layer.mergeAll(
    NodeServices.layer,
    Layer.succeed(CompanionHost, CompanionHost.of(host)),
    Layer.succeed(CompanionConfig, CompanionConfig.of(config)),
  );
  return { home, host, config, frontend, support, plist, logDirectory, layer, select, mark };
});
