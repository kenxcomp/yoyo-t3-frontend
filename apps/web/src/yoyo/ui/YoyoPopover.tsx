import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { type ReactNode, useState } from "react";

import { OpenPopupRegistration } from "../../components/ui/open-popups";
import { Popover } from "../../components/ui/popover";
import { usePortalContainer } from "../../components/ui/portal-container";

/** A glass popover at the button that opens it. Escape closes it and gives the focus back. */
export function YoyoPopover(props: {
  readonly title: ReactNode;
  /** What the button shows. */
  readonly trigger: ReactNode;
  /** The accessible name of the button, if `trigger` is not enough. */
  readonly triggerName?: string | undefined;
  /** The ID of an element that says more about the button. */
  readonly triggerDescribedBy?: string | undefined;
  /** `data-yoyo` of the button. */
  readonly triggerLook: string;
  readonly isQuiet?: boolean;
  readonly disabled?: boolean;
  readonly align?: "start" | "end";
  /** It exists only while the popover is open. */
  readonly children: (close: () => void) => ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        aria-label={props.triggerName}
        aria-describedby={props.triggerDescribedBy}
        disabled={props.disabled}
        data-yoyo={props.triggerLook}
        data-quiet={props.isQuiet === true ? "" : undefined}
      >
        {props.trigger}
      </PopoverPrimitive.Trigger>
      <YoyoPopup title={props.title} align={props.align}>
        {props.children(() => setOpen(false))}
      </YoyoPopup>
    </Popover>
  );
}

/** The dialog of a popover. `anchor` is the control that opened it, if that is not a trigger. */
export function YoyoPopup(props: {
  readonly title: ReactNode;
  readonly align?: "start" | "end" | undefined;
  readonly anchor?: () => HTMLElement | null;
  readonly children: ReactNode;
}) {
  const container = usePortalContainer();
  const { anchor } = props;
  return (
    <PopoverPrimitive.Portal container={container}>
      <OpenPopupRegistration />
      <PopoverPrimitive.Positioner
        align={props.align ?? "end"}
        {...(anchor === undefined ? {} : { anchor })}
        className="z-[130] max-w-(--available-width)"
        collisionPadding={12}
        side="bottom"
        sideOffset={6}
      >
        <PopoverPrimitive.Popup
          data-yoyo="popover glass dialog"
          {...(anchor === undefined ? {} : { finalFocus: anchor })}
        >
          <PopoverPrimitive.Title data-yoyo="dialog-title">{props.title}</PopoverPrimitive.Title>
          {props.children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
