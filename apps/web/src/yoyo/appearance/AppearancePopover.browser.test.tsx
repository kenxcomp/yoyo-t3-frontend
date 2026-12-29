import { describe, expect, it } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { setAppearanceMode } from "../../hooks/useTheme";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  getThemeDefinition,
  invalidateCustomThemes,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_HALVES_STORAGE_KEY,
} from "../../themePalette";
import { AppearancePopover } from "./AppearancePopover";

const MY_THEME = JSON.stringify([
  { id: "mine", label: "Mine", appearance: "dark", colors: { canvas: "#101010", text: "#fafafa" } },
]);

/** Starts from a user who already has a saved theme selected. */
function savedCustomTheme() {
  localStorage.clear();
  localStorage.setItem(CUSTOM_THEMES_STORAGE_KEY, MY_THEME);
  localStorage.setItem("t3code:theme", "mine");
  invalidateCustomThemes();
  setAppearanceMode("light");
  return {
    [Symbol.dispose]() {
      localStorage.clear();
      invalidateCustomThemes();
      setAppearanceMode("system");
    },
  };
}

const halves = () => JSON.parse(localStorage.getItem(THEME_HALVES_STORAGE_KEY) ?? "null");

describe("AppearancePopover", () => {
  it("picks one theme per appearance through T3's settings and keeps the saved theme", async () => {
    using _theme = savedCustomTheme();
    await using screen = await render(<AppearancePopover />);
    await screen.getByRole("button", { name: "Appearance" }).click();
    const light = page.getByRole("radiogroup", { name: "In light mode" });
    const dark = page.getByRole("radiogroup", { name: "In dark mode" });
    await expect.element(light.getByRole("radio", { name: "Nord" })).not.toBeChecked();

    await light.getByRole("radio", { name: "Paper" }).click();
    expect(halves()).toEqual({ light: "yoyo-paper" });
    expect(document.documentElement.dataset.themeId).toBe("yoyo-paper");

    await dark.getByRole("radio", { name: "Nord" }).click();
    expect(halves()).toEqual({ light: "yoyo-paper", dark: "yoyo-nord" });
    expect(document.documentElement.dataset.themeId).toBe("yoyo-paper");

    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    expect(localStorage.getItem(THEME_APPEARANCE_MODE_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.dataset.themeId).toBe("yoyo-nord");
    await expect.element(light.getByRole("radio", { name: "Paper" })).toBeChecked();
    await expect.element(dark.getByRole("radio", { name: "Nord" })).toBeChecked();

    expect(localStorage.getItem(CUSTOM_THEMES_STORAGE_KEY)).toBe(MY_THEME);
    expect(localStorage.getItem("t3code:theme")).toBe("mine");
  });

  it("follows the system with the theme picked for each appearance", async () => {
    using _theme = savedCustomTheme();
    localStorage.setItem(
      THEME_HALVES_STORAGE_KEY,
      JSON.stringify({ light: "yoyo-paper", dark: "yoyo-nord" }),
    );
    const systemIs = (value: string) =>
      cdp().send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value }],
      });
    await using _system = {
      [Symbol.asyncDispose]: async () => {
        await systemIs("");
      },
    };
    await systemIs("light");
    await using screen = await render(<AppearancePopover />);
    await screen.getByRole("button", { name: "Appearance" }).click();

    await page.getByRole("radio", { name: "Follow system" }).click();
    expect(document.documentElement.dataset.themeId).toBe("yoyo-paper");
    await systemIs("dark");
    await expect.poll(() => document.documentElement.dataset.themeId).toBe("yoyo-nord");
  });

  it("leaves a saved theme with the ID of a Yoyo theme in charge", async () => {
    using _theme = savedCustomTheme();
    expect(getThemeDefinition("yoyo-nord")?.label).toBe("Nord");
    localStorage.setItem(CUSTOM_THEMES_STORAGE_KEY, MY_THEME.replace('"mine"', '"yoyo-nord"'));
    invalidateCustomThemes();
    expect(getThemeDefinition("yoyo-nord")?.label).toBe("Mine");

    await using screen = await render(<AppearancePopover />);
    await screen.getByRole("button", { name: "Appearance" }).click();
    await expect.element(page.getByRole("radio", { name: "Paper" }).first()).toBeVisible();
    expect(page.getByRole("radio", { name: "Nord" }).elements()).toEqual([]);
  });

  it("is operable by keyboard and returns focus to its button", async () => {
    using _theme = savedCustomTheme();
    await using screen = await render(<AppearancePopover />);
    const button = screen.getByRole("button", { name: "Appearance" });
    await button.click();
    await expect.element(page.getByRole("dialog", { name: "Appearance" })).toBeVisible();

    await page.getByRole("radio", { name: "Light", exact: true }).click();
    await userEvent.keyboard("{ArrowRight}");
    expect(localStorage.getItem(THEME_APPEARANCE_MODE_STORAGE_KEY)).toBe("dark");

    await userEvent.keyboard("{Escape}");
    await expect.element(button).toHaveFocus();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});
