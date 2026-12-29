import "../yoyo.css";

import { useMessages } from "gt-react";
import type { ReactNode } from "react";

import { SidebarInset } from "../../components/ui/sidebar";
import { isElectron } from "../../env";
import { GlassBar } from "../ui/GlassBar";
import { MODULE_LABELS, YOYO_MODULES, YOYO_NAME, type YoyoModule } from "./modules";

/** The frame of every Yoyo page. Without `active` there is no navigation. */
export function YoyoShell(props: {
  readonly active: YoyoModule | null;
  readonly onSelect: (view: YoyoModule) => void;
  /** Controls at the right of the bar. */
  readonly tools?: ReactNode;
  readonly children: ReactNode;
}) {
  const m = useMessages();
  return (
    <SidebarInset data-yoyo="page" className="h-dvh min-h-0 overflow-hidden">
      <div data-yoyo="scroll">
        <div data-yoyo="column">{props.children}</div>
      </div>
      <div data-yoyo="bar" className={isElectron ? "drag-region" : undefined}>
        {props.active === null ? null : (
          <nav data-yoyo="nav" aria-label={YOYO_NAME}>
            <GlassBar>
              {YOYO_MODULES.map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-current={view === props.active ? "page" : undefined}
                  onClick={() => props.onSelect(view)}
                >
                  {m(MODULE_LABELS[view])}
                </button>
              ))}
            </GlassBar>
          </nav>
        )}
        {props.tools === undefined ? null : <div data-yoyo="tools">{props.tools}</div>}
      </div>
    </SidebarInset>
  );
}
