import type { ComponentProps } from "react";

/** A page has at most one `primary` button. `text` looks like quiet text. */
export function YoyoButton({
  look,
  ...props
}: Omit<ComponentProps<"button">, "className" | "style"> & {
  readonly look: "primary" | "ink" | "ghost" | "text";
}) {
  return (
    <button
      type="button"
      {...props}
      data-yoyo={look === "text" ? "text" : "button"}
      data-look={look}
    />
  );
}
