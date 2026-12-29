// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture construction and inspection use real OS paths.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixture paths are shared with OS-level assertions.
import * as NodePath from "node:path";
import { encodeManifest, payloadId, sortFiles, type PayloadFile } from "../src/setup/payload.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Manifest fixture digests include binary file bytes.
import * as NodeCrypto from "node:crypto";
import { standInYoyo } from "./standInYoyo.ts";

export const realPackage = process.env.YOYO_PACKAGE_DIR;

export async function write(file: string, text: string, mode = 0o644) {
  await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
  await NodeFSP.writeFile(file, text, { mode });
}

export async function listing(root: string) {
  const entries: Array<{
    path: string;
    type: "dir" | "link" | "file";
    mode: number;
    content: string;
  }> = [];
  async function walk(file: string) {
    const info = await NodeFSP.lstat(file);
    const mode = info.mode & 0o777;
    const path = NodePath.relative(root, file);
    if (info.isDirectory()) {
      entries.push({ path, type: "dir", mode, content: "" });
      for (const name of (await NodeFSP.readdir(file)).sort())
        await walk(NodePath.join(file, name));
    } else if (info.isSymbolicLink()) {
      entries.push({ path, type: "link", mode, content: await NodeFSP.readlink(file) });
    } else {
      entries.push({
        path,
        type: "file",
        mode,
        content: NodeCrypto.createHash("sha256")
          .update(await NodeFSP.readFile(file))
          .digest("hex"),
      });
    }
  }
  await walk(root);
  return entries;
}

export async function makePayload(frontend: string, revision = 1) {
  const folder = NodePath.join(frontend, "yoyo-package");
  const bundle = NodePath.join(folder, "companion.mjs");
  if (realPackage) {
    await NodeFSP.cp(realPackage, folder, { recursive: true });
    if (revision !== 1) await NodeFSP.appendFile(bundle, "\n// Updated fixture\n");
  } else {
    for (const { file, text, mode } of standInYoyo(NodePath.join(folder, "yoyo"), revision)) {
      await write(file, text, mode);
    }
    await NodeFSP.copyFile(new URL("../setup.sh", import.meta.url), NodePath.join(folder, "setup"));
    await NodeFSP.chmod(NodePath.join(folder, "setup"), 0o755);
    const runner = new URL("./isolatedUninstall.ts", import.meta.url).href;
    await write(
      bundle,
      [
        `export const revision = ${revision};`,
        `import { uninstallFromBundle } from ${JSON.stringify(runner)};`,
        "await uninstallFromBundle(import.meta.filename, process.argv.slice(2));",
      ].join("\n"),
    );
  }
  const files = sortFiles(
    (await listing(folder)).flatMap(({ type, path, mode, content }) =>
      type !== "file" || path === "manifest.json"
        ? []
        : [{ path, mode: mode & 0o111 ? "0755" : "0644", sha256: content } satisfies PayloadFile],
    ),
  );
  const id = payloadId(files);
  await write(
    NodePath.join(folder, "manifest.json"),
    encodeManifest({
      schema: 1,
      id,
      appVersion: "0.1.0",
      frontendCommit: "fixture",
      yoyoCommit: "fixture",
      helper: 1,
      files,
    }),
  );
  return { folder, bundle, files, id };
}
