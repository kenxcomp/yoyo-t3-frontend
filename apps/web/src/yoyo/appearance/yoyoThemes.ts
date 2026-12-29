import { parseThemeFile } from "@t3tools/shared/themeFile";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";

import catppuccin from "./themes/catppuccin.json";
import chapterThree from "./themes/chapter-three.json";
import graphite from "./themes/graphite.json";
import ledDot from "./themes/led-dot.json";
import nord from "./themes/nord.json";
import paper from "./themes/paper.json";

/**
 * Bundled with the web app only. BUILT_IN_THEMES also feeds mobile, the server CLI and the
 * reserved ids, and a reserved id would drop a custom theme the user saved under it.
 */
export const YOYO_THEMES: ReadonlyArray<ThemeDefinition> = [
  chapterThree,
  ledDot,
  graphite,
  paper,
  catppuccin,
  nord,
].map((file) => parseThemeFile(file));

/** The Yoyo themes a user can still get: a saved or published theme with the same id wins. */
export function availableYoyoThemes(
  ...replacements: ReadonlyArray<ReadonlyArray<ThemeDefinition>>
): ReadonlyArray<ThemeDefinition> {
  const replacedIds = new Set(replacements.flat().map(({ id }) => id));
  return YOYO_THEMES.filter(({ id }) => !replacedIds.has(id));
}
