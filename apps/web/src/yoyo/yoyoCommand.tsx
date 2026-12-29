import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../components/CommandPalette.logic";
import { DotGlyph } from "./ui/DotGlyph";
import { useYoyoSupported } from "./useYoyoSupported";

/** The command palette item, or null where Yoyo has no entry. */
export function useYoyoCommand(): CommandPaletteActionItem | null {
  const gt = useGT();
  const navigate = useNavigate();
  const supported = useYoyoSupported();
  if (!supported) return null;
  return {
    kind: "action",
    value: "action:yoyo",
    searchTerms: ["yoyo", "hub", "groups", "review", "retry", "models"],
    title: gt`Open Yoyo`,
    icon: <DotGlyph kind="hub" tone="current" className={ITEM_ICON_CLASS} />,
    run: () => navigate({ to: "/yoyo", search: { view: "hub" } }),
  };
}
