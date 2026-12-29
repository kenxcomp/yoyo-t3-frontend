import { T } from "gt-react";

import { cn } from "~/lib/utils";
import { DotGlyph } from "../ui/DotGlyph";
import { YOYO_NAME } from "./brand";

/**
 * The name of this frontend, always with the word that says it is unofficial. The sidebar measures
 * its brand to find its smallest width, so the stacked form must stay as narrow as the short name.
 */
export function YoyoBrand({
  layout,
  onBackdrop = false,
}: {
  readonly layout: "stacked" | "inline";
  readonly onBackdrop?: boolean;
}) {
  const stacked = layout === "stacked";
  return (
    <span
      className={cn(
        "inline-flex min-w-0 whitespace-nowrap",
        stacked ? "flex-col items-start" : "items-center gap-2",
        // The artwork fades into the page color right behind the second line.
        onBackdrop && "text-white text-shadow-md text-shadow-black/60",
      )}
    >
      <span
        className={cn(
          "inline-flex items-center gap-1 font-medium tracking-tight",
          stacked ? "text-sm leading-4" : "gap-1.5 text-lg",
          !onBackdrop && "text-foreground",
        )}
      >
        <DotGlyph
          kind="hub"
          tone="current"
          className={cn(
            "shrink-0",
            stacked ? "size-3.5" : "size-4.5",
            onBackdrop && "drop-shadow-md drop-shadow-black/60",
          )}
        />
        {YOYO_NAME}
      </span>
      <span
        className={cn(
          stacked ? "text-2xs leading-3" : "text-sm",
          !onBackdrop && "text-muted-foreground",
        )}
      >
        <T context="beside the name of this frontend: not made by the makers of T3 Code">
          Unofficial
        </T>
      </span>
    </span>
  );
}
