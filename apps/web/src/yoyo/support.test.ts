import { describe, expect, it } from "vite-plus/test";

import { isYoyoSupported } from "./support";

const desktop = { hasDesktopBridge: true, isMac: true };

describe("isYoyoSupported", () => {
  it.each([
    [{ hasDesktopBridge: false, isMac: true, localServerVersion: "0.1.17" }, false],
    [{ hasDesktopBridge: true, isMac: false, localServerVersion: "0.1.17" }, false],
    [{ ...desktop, localServerVersion: null }, false],
    [{ ...desktop, localServerVersion: "dev" }, false],
    [{ ...desktop, localServerVersion: "0.1.16" }, false],
    [{ ...desktop, localServerVersion: "0.1.17-beta.1" }, false],
    [{ ...desktop, localServerVersion: "0.1.17" }, true],
    [{ ...desktop, localServerVersion: "0.1.17+build.4" }, true],
    [{ ...desktop, localServerVersion: "0.1.18-beta.1" }, true],
    [{ ...desktop, localServerVersion: "0.2.0" }, true],
  ])("YR-09 %j -> %s", (input, expected) => {
    expect(isYoyoSupported(input)).toBe(expected);
  });
});
