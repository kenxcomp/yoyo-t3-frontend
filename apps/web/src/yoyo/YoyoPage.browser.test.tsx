import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { useComposerDraftStore } from "../composerDraftStore";
import { createNewThreadHandler } from "../hooks/useHandleNewThread";
import { bridgeContexts, capability, service } from "./connection/testkit/fixtures";
import { NO_TARGET_READS, type OfflineReason } from "./connection/model";
import { MODULE_START, type ModuleContext } from "./modulePlace";
import { openHubDraft } from "./openHubDraft";
import type { SetupCommand } from "./setup/setupCommand";
import { targetContext } from "./testkit/targetContext";
import { YoyoPage, type YoyoPageProps } from "./YoyoPage";

function actions(): YoyoPageProps["actions"] {
  return {
    selectView: vi.fn(),
    askAgain: vi.fn(),
    reconnect: vi.fn(),
    turnOnHub: vi.fn(async () => {}),
    backToApp: vi.fn(),
  };
}

const refused = {
  status: "refused",
  reason: "no_answer",
  detail: null,
  conversation: null,
} as const;
const modules: ModuleContext = {
  place: MODULE_START,
  deliveries: new Map(),
  hubWorking: false,
  threadTitle: () => null,
  repositoryName: () => null,
  actions: {
    go: () => {},
    openConversation: () => {},
    refresh: () => {},
    prepareAnswer: async () => refused,
    submit: async () => refused,
    checkAgain: async () => refused,
    lookAgain: () => {},
    lookAtCleanup: async () => refused,
    startCleanup: async () => {},
  },
};

const readyView = {
  instanceId: service.instanceId,
  capability,
  contexts: bridgeContexts(service.instanceId),
  checkoutKeys: new Map(),
  hub: { status: "missing", registration: "never", data: null, complete: true },
  groups: null,
  targets: NO_TARGET_READS,
  facts: "published",
} as const;

it("YP-01 puts the first-use instruction in a new draft and leaves the user's draft and transport alone", async () => {
  const instructionText = "/t3-kerrigan\nSet up my hub";
  const instruction = vi.fn(async () => instructionText);
  const projectRef = scopeProjectRef(
    EnvironmentId.make("yoyo-local"),
    ProjectId.make("yoyo-project"),
  );
  const initial = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true) };
  let startThread: ReturnType<typeof createNewThreadHandler>;
  let turnOn: Promise<void> | undefined;
  const run = vi.fn(() => {
    turnOn = openHubDraft({ instruction, projectRef, startThread });
    return turnOn;
  });
  await using screen = await render(
    <YoyoPage
      supported
      view="hub"
      modules={modules}
      targets={targetContext()}
      setupCommand={null}
      state={{ status: "ready", view: readyView }}
      actions={{ ...actions(), turnOnHub: run }}
    />,
  );
  const router = screen.router!;
  const handler = createNewThreadHandler(router);
  const existing = await act(() => handler(projectRef, { prompt: "My unfinished draft" }));
  expect(existing).not.toBeNull();
  await act(() => router.navigate({ href: "/yoyo" }));
  const started = vi.fn(handler);
  startThread = started;
  using send = vi.spyOn(WebSocket.prototype, "send");
  using fetch = vi.spyOn(globalThis, "fetch");

  expect(
    screen
      .getByRole("heading", { level: 1, name: "All your projects in one place", exact: true })
      .element(),
  ).toBeVisible();
  expect(
    screen
      .getByText("Decisions that need you line up here, one at a time.", { exact: true })
      .element(),
  ).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Turn on the hub", exact: true }));
  await act(async () => {
    await turnOn;
  });
  expect(run).toHaveBeenCalledOnce();
  expect(instruction).toHaveBeenCalledOnce();
  expect(started).toHaveBeenCalledOnce();
  const created = await started.mock.results[0]?.value;
  expect(created).not.toBeNull();
  expect(created?.draftId).not.toBe(existing?.draftId);
  expect(useComposerDraftStore.getState().getComposerDraft(existing!.draftId)?.prompt).toBe(
    "My unfinished draft",
  );
  expect(useComposerDraftStore.getState().getComposerDraft(created!.draftId)?.prompt).toBe(
    instructionText,
  );
  expect(router.state.location.pathname).toBe(`/draft/${created!.draftId}`);
  // The test runner talks to this page over its own socket.
  const appSockets = send.mock.contexts.filter(
    (socket) => !(socket instanceof WebSocket && socket.url.includes("/__vitest")),
  );
  expect(appSockets).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  { step: "waiting", text: "Check that both codes match." },
  { step: "queued", text: "Another window is asking first." },
] as const)("YP-01 shows the approval code while $step", async ({ step, text }) => {
  const handlers = actions();
  await using screen = await render(
    <YoyoPage
      supported
      view="hub"
      modules={modules}
      targets={targetContext()}
      setupCommand={null}
      state={{ status: "approval", step, code: "Q5M9-8TK3" }}
      actions={handlers}
    />,
  );
  expect(
    screen
      .getByRole("heading", { level: 1, name: "Allow this window to connect", exact: true })
      .element(),
  ).toBeVisible();
  expect(screen.getByText(text, { exact: true }).element()).toBeVisible();
  expect(screen.getByText("Q5M9-8TK3", { exact: true }).element()).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Back to conversations", exact: true }));
  expect(handlers.backToApp).toHaveBeenCalledOnce();
});

it("YP-01 offers retry and Back after a refused approval", async () => {
  const handlers = actions();
  await using screen = await render(
    <YoyoPage
      supported
      view="hub"
      modules={modules}
      targets={targetContext()}
      setupCommand={null}
      state={{ status: "approval", step: "declined", code: null }}
      actions={handlers}
    />,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Not connected yet", exact: true }).element(),
  ).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Ask again", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Back to conversations", exact: true }));
  expect(handlers.askAgain).toHaveBeenCalledOnce();
  expect(handlers.backToApp).toHaveBeenCalledOnce();
});

const setupCommand = {
  kind: "known",
  command: "sh '/Volumes/Team Builds/Yoyo/yoyo-package/setup' install",
} as const;

it.each([setupCommand, null, { kind: "without_setup" }] as const)(
  "YU-05 keeps the lost connection state after a previously ready session (%j)",
  async (command) => {
    const handlers = actions();
    await using screen = await render(
      <YoyoPage
        supported
        view="hub"
        modules={modules}
        targets={targetContext()}
        setupCommand={command}
        state={{
          status: "offline",
          since: 1_800_000_000_000,
          reason: "companion_missing",
          wasConnected: true,
        }}
        actions={handlers}
      />,
    );
    expect(
      screen
        .getByRole("heading", { level: 1, name: "The local connection is lost", exact: true })
        .element(),
    ).toBeVisible();
    expect(
      screen
        .getByText(
          "Running tasks are not affected. You can still answer questions in their conversations.",
          { exact: true },
        )
        .element(),
    ).toBeVisible();
    expect(screen.getByRole("navigation").elements()).toHaveLength(0);
    const details = screen.getByText("Show details", { exact: true });
    expect(details.element().closest("details")).not.toHaveAttribute("open");
    await userEvent.click(details);
    expect(details.element().closest("details")).toHaveAttribute("open");
    const reason =
      command?.kind === "known"
        ? "The Yoyo helper is not running. To start it, run this in the Terminal app:"
        : "The Yoyo helper is not running.";
    expect(screen.getByText(reason, { exact: true }).element()).toBeVisible();
    expect(screen.getByText(setupCommand.command, { exact: true }).elements()).toHaveLength(
      command?.kind === "known" ? 1 : 0,
    );
    await userEvent.click(screen.getByRole("button", { name: "Reconnect", exact: true }));
    await userEvent.click(
      screen.getByRole("button", { name: "Back to conversations", exact: true }),
    );
    expect(handlers.reconnect).toHaveBeenCalledOnce();
    expect(handlers.backToApp).toHaveBeenCalledOnce();
  },
);

it("YP-01 shows the minimum T3 version and Back without module navigation", async () => {
  const handlers = actions();
  await using screen = await render(
    <YoyoPage
      supported={false}
      view="hub"
      modules={modules}
      targets={targetContext()}
      setupCommand={null}
      state={null}
      actions={handlers}
    />,
  );
  expect(
    screen
      .getByRole("heading", { level: 1, name: "Needs T3 Code 0.1.18 or newer", exact: true })
      .element(),
  ).toBeVisible();
  expect(
    screen.getByText("The web panels keep working until then.", { exact: true }).element(),
  ).toBeVisible();
  expect(screen.getByRole("navigation").elements()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "Back to conversations", exact: true }));
  expect(handlers.backToApp).toHaveBeenCalledOnce();
});

it.each(["damaged", "busy", "error"] as const)(
  "YP-01 a %s hub never shows first use",
  async (status) => {
    await using screen = await render(
      <YoyoPage
        supported
        view="hub"
        modules={modules}
        targets={targetContext()}
        setupCommand={null}
        state={{ status: "ready", view: { ...readyView, hub: { ...readyView.hub, status } } }}
        actions={actions()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Turn on the hub", exact: true }).elements(),
    ).toHaveLength(0);
    expect(
      screen
        .getByRole("heading", { level: 1, name: "The hub can't be read right now.", exact: true })
        .element(),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again", exact: true }).element()).toBeVisible();
  },
);

function offlinePage(
  reason: OfflineReason,
  command: SetupCommand | null,
  wasConnected = false,
  handlers = actions(),
) {
  return (
    <YoyoPage
      supported
      view="hub"
      modules={modules}
      targets={targetContext()}
      setupCommand={command}
      state={{ status: "offline", reason, since: 1_800_000_000_000, wasConnected }}
      actions={handlers}
    />
  );
}

it("YU-01 offers this Mac's setup command and keyboard-accessible actions on first use", async () => {
  const handlers = actions();
  await using screen = await render(
    offlinePage("companion_missing", setupCommand, false, handlers),
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Set up Yoyo on this Mac" }).element(),
  ).toBeVisible();
  expect(
    screen
      .getByText(
        "Open the Terminal app, paste this command and press Return. This page connects by itself.",
      )
      .element(),
  ).toBeVisible();
  expect(
    screen.getByText("If Yoyo worked before, the same command repairs it.").element(),
  ).toBeVisible();
  expect(screen.getByText(setupCommand.command, { exact: true }).element()).toBeVisible();
  const copy = screen.getByRole("button", { name: "Copy command", exact: true });
  const back = screen.getByRole("button", { name: "Back to conversations", exact: true });
  expect(screen.container.querySelectorAll('[data-look="primary"]')).toHaveLength(1);
  expect(copy.element()).toHaveAttribute("data-look", "primary");
  await userEvent.tab();
  expect(copy.element()).toHaveFocus();
  await userEvent.tab();
  expect(back.element()).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(handlers.backToApp).toHaveBeenCalledOnce();
});

it.each([
  {
    reason: "helper_outdated",
    title: "Yoyo needs an update",
    next: "This page connects by itself.",
    reconnect: false,
  },
  {
    reason: "contract_unsupported",
    title: "Yoyo needs an update",
    next: "Then choose Reconnect.",
    reconnect: true,
  },
  {
    reason: "bridge_missing",
    title: "Yoyo was not found",
    next: "This page then asks you to connect again.",
    reconnect: false,
  },
] as const)(
  "YU-04 offers setup for $reason and clears it on a compatible connection",
  async ({ reason, title, next, reconnect }) => {
    const handlers = actions();
    await using screen = await render(offlinePage(reason, setupCommand, false, handlers));
    expect(screen.getByRole("heading", { level: 1, name: title }).element()).toBeVisible();
    expect(screen.getByText(setupCommand.command, { exact: true }).element()).toBeVisible();
    expect(
      screen
        .getByText(`Open the Terminal app, paste this command and press Return. ${next}`)
        .element(),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy command" }).element()).toBeEnabled();
    const retry = screen.getByRole("button", { name: "Reconnect", exact: true });
    if (reconnect) {
      expect(retry.element()).toHaveAttribute("data-look", "ghost");
      await userEvent.click(retry);
      expect(handlers.reconnect).toHaveBeenCalledOnce();
    } else {
      expect(retry.elements()).toHaveLength(0);
    }
    await screen.rerender(
      <YoyoPage
        supported
        view="hub"
        modules={modules}
        targets={targetContext()}
        setupCommand={setupCommand}
        state={{ status: "ready", view: readyView }}
        actions={handlers}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "All your projects in one place" }).element(),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: title }).elements()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Copy command" }).elements()).toHaveLength(0);
  },
);
