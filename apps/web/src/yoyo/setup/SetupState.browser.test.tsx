import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { AnchoredToastProvider, ToastProvider } from "../../components/ui/toast";
import { SetupState } from "../states/SetupState";
import type { SetupCommand } from "./setupCommand";

const command = { kind: "known", command: "sh ~/release/yoyo-package/setup install" } as const;
const noop = () => {};

it.each(["accepted", "refused"] as const)(
  "YU-02 handles a clipboard write when it is %s",
  async (result) => {
    using write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(() =>
        result === "accepted" ? Promise.resolve() : Promise.reject(new Error("Clipboard denied")),
      );
    using _fallback = vi.spyOn(document, "execCommand").mockReturnValue(false);
    await using screen = await render(
      <ToastProvider>
        <AnchoredToastProvider>
          <SetupState cause="first_use" command={command} reconnect={noop} backToApp={noop} />
        </AnchoredToastProvider>
      </ToastProvider>,
    );
    const copy = screen.getByRole("button", { name: "Copy command", exact: true });
    expect(copy.element()).toBeEnabled();
    using _timers = fakeTimers();
    await act(() => (copy.element() as HTMLButtonElement).click());
    expect(write).toHaveBeenCalledExactlyOnceWith(command.command);
    if (result === "accepted") {
      const copied = screen.getByRole("button", { name: "Copied", exact: true });
      expect(copied.element()).toBeVisible();
      const live = screen.container.querySelectorAll('[aria-live="polite"], [role="status"]');
      expect([...live].some((element) => element.textContent === "Copied")).toBe(true);
      await act(() => vi.advanceTimersByTimeAsync(1_999));
      expect(copied.element()).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(copy.element()).toBeEnabled();
    } else {
      expect(page.getByText("Failed to copy", { exact: true }).element()).toBeVisible();
      expect(copy.element()).toBeEnabled();
      const text = screen.getByText(command.command, { exact: true }).element();
      expect(text).toBeVisible();
      expect(getComputedStyle(text).userSelect).not.toBe("none");
    }
  },
);

it.each([
  {
    label: "loading",
    setup: null,
    text: "Open the Terminal app, paste this command and press Return. This page connects by itself.",
  },
  {
    label: "default",
    setup: { kind: "default", command: "sh ~/.t3-extensions/active/yoyo-package/setup install" },
    text: "If you chose another frontend folder in T3 Code, use the path of that folder.",
  },
  {
    label: "without setup",
    setup: { kind: "without_setup" },
    text: "This frontend was built without the setup program. Install the release package of the Yoyo frontend and choose it in T3 Code.",
  },
] satisfies ReadonlyArray<{ label: string; setup: SetupCommand | null; text: string }>)(
  "YU-01 explains the $label command state",
  async ({ setup, text }) => {
    await using screen = await render(
      <SetupState cause="first_use" command={setup} reconnect={noop} backToApp={noop} />,
    );
    expect(
      screen.getByRole("heading", { name: "Set up Yoyo on this Mac" }).element(),
    ).toBeVisible();
    expect(screen.getByText(text, { exact: true }).element()).toBeVisible();
    const copy = screen.getByRole("button", { name: "Copy command", exact: true });
    if (setup === null) {
      expect(copy.element()).toBeDisabled();
    } else if (setup.kind === "without_setup") {
      expect(copy.elements()).toHaveLength(0);
      expect(
        screen
          .getByText(
            "Open the Terminal app, paste this command and press Return. This page connects by itself.",
            { exact: true },
          )
          .elements(),
      ).toHaveLength(0);
    } else {
      expect(screen.getByText(setup.command, { exact: true }).element()).toBeVisible();
      expect(copy.element()).toBeEnabled();
    }
    expect(screen.getByRole("button", { name: "Back to conversations" }).element()).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reconnect", exact: true }).elements()).toHaveLength(
      0,
    );
    expect(screen.getByText(/restart your agent sessions/i).elements()).toHaveLength(0);
  },
);
