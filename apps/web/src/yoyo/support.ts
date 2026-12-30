import { parseSemver } from "@t3tools/shared/semver";

const MINIMUM = [0, 1, 18] as const;

/**
 * Whether this app can use Yoyo. The companion runs only on macOS beside the desktop app. A
 * pre-release of the minimum version is below it, as in the bridge. An unknown version is not
 * supported yet.
 */
export function isYoyoSupported(input: {
  readonly hasDesktopBridge: boolean;
  readonly isMac: boolean;
  readonly localServerVersion: string | null;
}): boolean {
  if (!input.hasDesktopBridge || !input.isMac || input.localServerVersion === null) return false;
  const version = parseSemver(input.localServerVersion);
  if (version === null) return false;
  const parts = [version.major, version.minor, version.patch];
  for (const [index, minimum] of MINIMUM.entries()) {
    const part = parts[index]!;
    if (part !== minimum) return part > minimum;
  }
  return version.prerelease.length === 0;
}
