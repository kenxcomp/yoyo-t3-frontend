import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { useGT, useMessages } from "gt-react";
import { useId } from "react";

import { notifyThemeSaveFailure } from "../../components/CommandPaletteThemeItems";
import { OpenPopupRegistration } from "../../components/ui/open-popups";
import { Popover } from "../../components/ui/popover";
import { usePortalContainer } from "../../components/ui/portal-container";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useCustomThemes } from "../../hooks/useCustomThemes";
import { useEnvironmentThemeDefinitions } from "../../hooks/useEnvironmentTheme";
import { useTheme } from "../../hooks/useTheme";
import {
  getThemeColorsForMode,
  getThemeDefinition,
  type ThemeAppearance,
  type ThemePreferenceMode,
} from "../../themePalette";
import { availableYoyoThemes } from "./yoyoThemes";

function AppearanceIcon() {
  return (
    <svg
      aria-hidden
      className="size-4.25"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      viewBox="0 0 24 24"
    >
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4v16a8 8 0 0 0 0-16z" fill="currentColor" />
    </svg>
  );
}

function ModeControl() {
  const gt = useGT();
  const messages = useMessages();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const modes: ReadonlyArray<{ mode: ThemePreferenceMode; label: string }> = [
    { mode: "system", label: gt`Follow system` },
    { mode: "light", label: gt({ context: "appearance" })`Light` },
    { mode: "dark", label: gt({ context: "appearance" })`Dark` },
  ];
  return (
    <RadioGroupPrimitive
      aria-label={gt`Appearance mode`}
      className="flex rounded-full bg-foreground/6 p-0.75"
      value={appearanceMode}
      onValueChange={(mode: ThemePreferenceMode) => {
        if (!setAppearanceMode(mode)) notifyThemeSaveFailure(messages);
      }}
    >
      {modes.map(({ mode, label }) => (
        <RadioPrimitive.Root
          className="flex-1 cursor-pointer rounded-full px-3.5 py-1.25 text-center whitespace-nowrap text-muted-foreground data-checked:bg-popover data-checked:font-semibold data-checked:text-foreground data-checked:shadow-sm data-checked:shadow-(color:--yoyo-shadow-near) forced-colors:data-checked:outline-2 forced-colors:data-checked:outline-solid forced-colors:data-checked:-outline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground"
          key={mode}
          value={mode}
        >
          {label}
        </RadioPrimitive.Root>
      ))}
    </RadioGroupPrimitive>
  );
}

function ThemeList({ appearance, label }: { appearance: ThemeAppearance; label: string }) {
  const messages = useMessages();
  const labelId = useId();
  const { theme, themeHalves, setThemeHalf } = useTheme();
  const themes = availableYoyoThemes(useCustomThemes(), useEnvironmentThemeDefinitions());
  const selectedId = themeHalves?.[appearance] ?? getThemeDefinition(theme)?.id ?? "";
  return (
    <div>
      <div className="px-2 py-1 text-muted-foreground" id={labelId}>
        {label}
      </div>
      <RadioGroupPrimitive
        aria-labelledby={labelId}
        value={selectedId}
        onValueChange={(themeId: string) => {
          if (!setThemeHalf(appearance, themeId)) notifyThemeSaveFailure(messages);
        }}
      >
        {themes.map((yoyoTheme) => {
          const colors = getThemeColorsForMode(yoyoTheme, appearance) ?? yoyoTheme.colors;
          return (
            <RadioPrimitive.Root
              className="grid w-full cursor-pointer grid-cols-[30px_1fr] items-center gap-3 rounded-xl px-2 py-1.75 text-start text-sm leading-normal hover:bg-foreground/4 data-checked:bg-foreground/6 dark:hover:bg-foreground/5 dark:data-checked:bg-foreground/6 forced-colors:data-checked:outline-2 forced-colors:data-checked:outline-solid forced-colors:data-checked:-outline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground"
              key={yoyoTheme.id}
              value={yoyoTheme.id}
            >
              <span
                aria-hidden
                data-yoyo="swatch"
                className="flex h-4.5 overflow-hidden rounded-full"
              >
                {[colors.canvas, colors.text, colors.accent].map((color) => (
                  <span className="flex-1" key={color} style={{ backgroundColor: color }} />
                ))}
              </span>
              <span>{yoyoTheme.label}</span>
            </RadioPrimitive.Root>
          );
        })}
      </RadioGroupPrimitive>
    </div>
  );
}

/** A shortcut to T3's own appearance settings. It keeps no selection of its own. */
export function AppearancePopover() {
  const gt = useGT();
  const container = usePortalContainer();
  const title = gt`Appearance`;
  return (
    <Popover>
      <SharedTooltipTrigger
        label={title}
        render={
          <PopoverPrimitive.Trigger
            aria-label={title}
            className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-foreground/4 hover:text-foreground dark:hover:bg-foreground/5"
          >
            <AppearanceIcon />
          </PopoverPrimitive.Trigger>
        }
      />
      <PopoverPrimitive.Portal container={container}>
        <OpenPopupRegistration />
        <PopoverPrimitive.Positioner
          align="end"
          className="z-[130] max-w-(--available-width)"
          collisionPadding={12}
          side="bottom"
          sideOffset={6}
        >
          <PopoverPrimitive.Popup
            data-yoyo="popover glass"
            className="max-h-(--available-height) w-86 max-w-full overflow-auto p-3.5 text-foreground outline-none transition-[opacity,translate] duration-180 ease-out data-starting-style:translate-y-1.5 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none"
          >
            <PopoverPrimitive.Title className="px-2 pt-0.5 pb-2 font-semibold">
              {title}
            </PopoverPrimitive.Title>
            <ModeControl />
            <div className="mt-3 grid grid-cols-2 gap-2">
              <ThemeList appearance="light" label={gt`In light mode`} />
              <ThemeList appearance="dark" label={gt`In dark mode`} />
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </Popover>
  );
}
