import {
  BUNDLE_FILE_NAME,
  MANIFEST_FILE_NAME,
  PAYLOAD_FOLDER,
  SETUP_FILE_NAME,
  YOYO_FOLDER,
  YOYO_PLUGINS,
} from "../../../apps/yoyo-companion/src/setup/payload.ts";

export const LICENSE_FILE = "LICENSE";
export const NOTICE_FILE = "NOTICE.md";
export const YOYO_PATH = `${PAYLOAD_FOLDER}/${YOYO_FOLDER}`;
/** Inside a Yoyo repository. */
export const BRIDGE_CONTRACT_FILE = "plugins/t3-workflow/nativebridge/__init__.py";
export const installerFile = (plugin: string) => `plugins/${plugin}/scripts/install-skills.sh`;

export const REQUIRED_FILES = [
  "index.html",
  "yoyo-frontend.json",
  LICENSE_FILE,
  ...[SETUP_FILE_NAME, BUNDLE_FILE_NAME, MANIFEST_FILE_NAME].map(
    (name) => `${PAYLOAD_FOLDER}/${name}`,
  ),
  ...[LICENSE_FILE, BRIDGE_CONTRACT_FILE, ...YOYO_PLUGINS.map(installerFile)].map(
    (path) => `${YOYO_PATH}/${path}`,
  ),
];

/** The bridge contract that a snapshot has, or null. No code of the snapshot runs for this. */
export const readBridgeContract = (source: string): number | null => {
  const contract = /^CONTRACT[ \t]*=[ \t]*(\d+)[ \t]*(?:#.*)?$/mu.exec(source)?.[1];
  return contract === undefined ? null : Number(contract);
};

const OMITTED_YOYO_FOLDERS =
  /^plugins\/(?:[^/]+\/(?:tests|scripts\/fixtures|docs\/images)|t3-workflow\/benchmarks)\//u;

const isOmittedFromYoyo = (path: string) =>
  OMITTED_YOYO_FOLDERS.test(path) ||
  // `policy/` and `references/` have files with such names that Yoyo needs at run time.
  (/(?:^|\/)test[_-][^/]*$/u.test(path) && !/\/(?:policy|references)\//u.test(path));

/** Why a file of the package folder must not be released. `path` is relative to that folder. */
export const omissionReason = (
  path: string,
): "source_map" | "live_endpoint_file" | "omitted_file" | undefined => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.endsWith(".map")) return "source_map";
  if (name === "yoyo-companion.json") return "live_endpoint_file";
  if (name === "t3ext-manifest.json" || name === ".DS_Store" || path.startsWith(".vite/")) {
    return "omitted_file";
  }
  return path.startsWith(`${YOYO_PATH}/`) && isOmittedFromYoyo(path.slice(YOYO_PATH.length + 1))
    ? "omitted_file"
    : undefined;
};
