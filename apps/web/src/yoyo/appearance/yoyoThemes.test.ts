import { parseThemeColor, themeContrastRatio, themeOklchToRgb } from "@t3tools/shared/themeColors";
import { THEME_COLOR_ROLES } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import { getThemeColorsForMode } from "../../themePalette";
import { YOYO_THEMES } from "./yoyoThemes";

const THEME_FILES = import.meta.glob<{ colors: object; variants: { dark: object } }>(
  "./themes/*.json",
  { eager: true, import: "default" },
);

const PALETTES = YOYO_THEMES.flatMap((theme) =>
  (["light", "dark"] as const).map((mode) => ({
    name: `${theme.label} ${mode}`,
    id: theme.id,
    colors: getThemeColorsForMode(theme, mode)!,
  })),
);

function rgb(color: string) {
  const parsed = parseThemeColor(color);
  if (!parsed) throw new Error(`Expected a theme color, received ${color}`);
  return themeOklchToRgb(parsed.color);
}

const contrast = (first: string, second: string) => themeContrastRatio(rgb(first), rgb(second));

describe("Yoyo themes", () => {
  it("states every role, so no color falls back to a T3 default", () => {
    const files = Object.values(THEME_FILES);
    expect(files).toHaveLength(6);
    for (const file of files) {
      expect(Object.keys(file.colors).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
      expect(Object.keys(file.variants.dark).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
    }
  });

  it.each(PALETTES)("keeps $name text readable", ({ colors }) => {
    for (const surface of [
      colors.canvas,
      colors.surface,
      colors.surfaceRaised,
      colors.surfaceOverlay,
      colors.muted,
      colors.secondary,
      colors.accentSurface,
      colors.toolbarControlHover,
    ]) {
      expect(contrast(colors.text, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.mutedForeground, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.secondaryLabel, surface)).toBeGreaterThanOrEqual(4.5);
    }
    // The unselected labels of the appearance mode control sit on a 6% text tint of the popover.
    const track = rgb(colors.surfaceOverlay);
    const tint = rgb(colors.text);
    expect(
      themeContrastRatio(rgb(colors.mutedForeground), {
        r: track.r * 0.94 + tint.r * 0.06,
        g: track.g * 0.94 + tint.g * 0.06,
        b: track.b * 0.94 + tint.b * 0.06,
      }),
    ).toBeGreaterThanOrEqual(4.5);
    for (const row of [
      colors.sidebar,
      colors.sidebarRowHover,
      colors.sidebarRowActive,
      colors.sidebarRowSelected,
    ]) {
      expect(contrast(colors.sidebarMutedForeground, row)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.secondaryLabel, row)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.mutedForeground, row)).toBeGreaterThanOrEqual(4.5);
    }
    for (const button of [colors.messageAction, colors.messageActionHover]) {
      expect(contrast(colors.messageActionForeground, button)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(PALETTES.filter(({ id }) => id === "yoyo-led-dot" || id === "yoyo-graphite"))(
    "reserves the signal color of $name for dots",
    ({ colors }) => {
      const signalRoles = THEME_COLOR_ROLES.filter((role) => colors[role] === colors.accent);
      expect(signalRoles).toEqual(["accent"]);
      expect(contrast(colors.messageAction, colors.canvas)).toBeGreaterThanOrEqual(7);
    },
  );
});
