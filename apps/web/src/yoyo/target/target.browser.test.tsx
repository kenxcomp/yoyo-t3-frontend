import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createContext, use } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { localThreadsAtom } from "../connection/localThreads";
import { NO_TARGET_READS, type YoyoConnectionView } from "../connection/model";
import { groupOf } from "../connection/testkit/businessFixtures";
import { bridgeContexts, capability, service } from "../connection/testkit/fixtures";
import {
  auditFixture,
  checkoutId,
  modelsFixture,
  modelsTarget,
  retryFixture,
  reviewTarget,
  threadId,
} from "../connection/testkit/moduleFixtures";
import { ModelsModule } from "../models/ModelsModule";
import { MODULE_START } from "../modulePlace";
import { RetryModule } from "../retry/RetryModule";
import { ReviewModule } from "../review/ReviewModule";
import { hub } from "../testkit/fixtures";
import { moduleContext } from "../testkit/moduleContext";
import { targetContext } from "../testkit/targetContext";
import { type LocalThread, nextCheckoutKeys, type TargetProject } from "./target";
import { type TargetActionsOfSession, useTargets } from "./useTargets";

const conversation: LocalThread = {
  threadId,
  title: "Background schedule",
  folder: "/sample/repo",
  usedAt: 2,
  isArchived: false,
  isWorking: false,
};
const lead = { ...conversation, title: "Release lead", threadId: "thread-old", usedAt: 1 };
const contexts = bridgeContexts(service.instanceId);
const project: TargetProject = {
  repositoryId: contexts.repositories[0]!.repositoryId,
  checkoutId,
  name: "Sample",
  folder: null,
  conversations: [conversation, lead],
};
const group = {
  ...groupOf("release"),
  repositoryId: project.repositoryId,
  leadThreadId: lead.threadId,
  link: lead.threadId,
};
const explanation =
  "This conversation only schedules in the background. Settings and reviews are changed in its main conversation.";
const designMethod = "Design method";
const mainConversation = "Go to the main conversation";

const fixture = (initiallyDispatcher: boolean) => {
  const target = initiallyDispatcher ? { ...modelsTarget, threadId } : modelsTarget;
  const view: YoyoConnectionView = {
    instanceId: service.instanceId,
    capability,
    contexts,
    checkoutKeys: new Map(),
    hub: hub(),
    facts: "published",
    groups: { status: "ok", complete: true, data: { groups: [group], focus: null, problems: [] } },
    targets: {
      ...NO_TARGET_READS,
      models: {
        target,
        status: "ok",
        revision: "models-1",
        complete: true,
        data: {
          ...modelsFixture,
          scope: initiallyDispatcher
            ? { threadId, threadScope: group.groupId, role: "dispatcher" }
            : { threadId: null, threadScope: null, role: "none" },
        },
      },
    },
  };
  const context = moduleContext({
    place: { ...MODULE_START, part: initiallyDispatcher ? "thread" : "project" },
  });
  const targets = targetContext({
    projects: [project],
    shown: { project, conversation, group: null, taskId: null, isGone: false },
  });
  return { props: { ...context, ...targets, view }, context, targets };
};

it("YT-02 Dispatcher role leaves model settings readable and prevents writes", async () => {
  const { props, targets } = fixture(true);
  await using screen = await render(<ModelsModule {...props} />);
  const heading = screen.getByRole("heading", { level: 1, name: "Who does which step" });
  expect(heading.query()).not.toBeNull();
  await expect.element(screen.getByText(explanation)).toBeVisible();
  await userEvent.click(screen.getByText("Interface design", { exact: true }));
  const edit = screen.getByRole("radio", { name: "Use an external tool" });
  if (edit.query()) await expect.element(edit).toBeDisabled();
  const save = screen.getByRole("button", { name: "Save", exact: true });
  if (save.query()) await expect.element(save).toBeDisabled();
  expect(targets.targetActions.write).not.toHaveBeenCalled();
});

it.each([lead.threadId, null])(
  "YT-02 Dispatcher refusal after a role change leaves settings readable (link %s)",
  async (link) => {
    const { props, targets, context } = fixture(false);
    targets.targetActions.write.mockResolvedValue({ status: "dispatcher", link });
    await using screen = await render(<ModelsModule {...props} />);
    await userEvent.click(screen.getByText("Interface design", { exact: true }));
    const mode = screen.getByRole("radio", { name: "Use an external tool" });
    expect(mode.query()).not.toBeNull();
    await expect.element(mode).toBeEnabled();
    await userEvent.click(mode);
    await userEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
    await expect.element(screen.getByText(explanation)).toBeVisible();
    await expect.element(screen.getByRole("radiogroup", { name: designMethod })).toBeVisible();
    expect(targets.targetActions.write).toHaveBeenCalledTimes(1);
    expect(targets.targetActions.write).toHaveBeenCalledWith(
      expect.objectContaining({ conversation: threadId, target: modelsTarget }),
    );
    const save = screen.getByRole("button", { name: "Save", exact: true });
    if (save.query()) await expect.element(save).toBeDisabled();
    if (link !== null) {
      await userEvent.click(screen.getByRole("button", { name: mainConversation }));
      const destinations = [
        ...targets.targetActions.choose.mock.calls,
        ...context.actions.openConversation.mock.calls,
        ...context.actions.go.mock.calls,
      ];
      expect(destinations.flat()).toContainEqual(
        expect.toBeOneOf([{ thread: lead.threadId }, { threadId: lead.threadId }]),
      );
    }
  },
);

it("YT-02 a Dispatcher can read decisions without confirming them", async () => {
  const { props, targets } = fixture(true);
  const audit = {
    ...auditFixture,
    scope: { threadId, threadScope: group.groupId, role: "dispatcher" as const },
  };
  const session = audit.sessions.find((row) => row.session === audit.selected?.session);
  if (!session || !audit.selected) throw new Error("Expected a selected review fixture");
  const view: YoyoConnectionView = {
    ...props.view,
    targets: {
      ...NO_TARGET_READS,
      review: {
        target: reviewTarget,
        complete: true,
        status: "ok",
        revision: "audit-1",
        data: { audit, scoped: [], shown: { session, detail: audit.selected, patrols: [] } },
      },
    },
  };
  await using screen = await render(
    <ReviewModule {...props} view={view} place={{ ...MODULE_START, thread: threadId }} />,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: /decisions were made for you/ }).query(),
  ).not.toBeNull();
  await expect.element(screen.getByText(explanation)).toBeVisible();
  const seen = screen.getByRole("button", { name: "Seen", exact: true });
  if (seen.query()) await expect.element(seen).toBeDisabled();
  expect(targets.targetActions.write).not.toHaveBeenCalled();
});

it("YT-02 a refusal in the settings leaves the retry of a Dispatcher open", async () => {
  const { props, targets } = fixture(false);
  targets.targetActions.write.mockResolvedValue({ status: "dispatcher", link: null });
  const settings = await render(<ModelsModule {...props} />);
  await userEvent.click(settings.getByText("Interface design", { exact: true }));
  await userEvent.click(settings.getByRole("radio", { name: "Use an external tool" }));
  await userEvent.click(settings.getByRole("button", { name: "Save", exact: true }));
  await expect.element(settings.getByText(explanation)).toBeVisible();
  await settings.unmount();
  const view: YoyoConnectionView = {
    ...props.view,
    targets: {
      ...NO_TARGET_READS,
      retry: {
        target: { module: "retry", checkoutId, threadId },
        complete: true,
        status: "ok",
        revision: "retry-1",
        data: retryFixture,
      },
    },
  };
  await using screen = await render(
    <RetryModule
      {...props}
      view={view}
      place={{ ...MODULE_START, thread: threadId, part: "new" }}
    />,
  );
  await expect
    .element(screen.getByRole("button", { name: "Retry from here", exact: true }))
    .toBeEnabled();
  expect(screen.getByText(explanation).query()).toBeNull();
});

/** The main checkout with a conversation, and a worktree without one. */
const viewOf = (instanceId: string): YoyoConnectionView => {
  const [repository] = bridgeContexts(instanceId).repositories;
  const [main] = repository!.checkouts;
  const topic = { ...main!, checkoutId: `${instanceId}-topic`, name: "topic", threads: [] };
  const target = { ...modelsTarget, checkoutId: topic.checkoutId };
  const listed = { repositories: [{ ...repository!, checkouts: [main!, topic] }] };
  return {
    ...fixture(false).props.view,
    instanceId,
    contexts: listed,
    checkoutKeys: nextCheckoutKeys(new Map(), listed),
    targets: {
      ...NO_TARGET_READS,
      models: {
        target,
        status: "ok",
        revision: "models-1",
        complete: true,
        data: { ...modelsFixture, scope: { threadId: null, threadScope: null, role: "none" } },
      },
    },
  };
};
const ShownView = createContext(viewOf("bridge-first"));

it("YM-04 a project, a draft and a typed name outlive a restart of the bridge", async () => {
  const write = vi.fn<TargetActionsOfSession["write"]>(async () => ({ status: "not_now" }));
  const actions = {
    write,
    publishFacts: async () => "published",
  } as Partial<TargetActionsOfSession> as TargetActionsOfSession;
  const context = moduleContext({ place: { ...MODULE_START, part: "project" } });
  function Page() {
    const view = use(ShownView);
    const { targets } = useTargets({ state: { status: "ready", view }, actions });
    return <ModelsModule {...context} {...targets} view={view} />;
  }
  const root = createRootRoute();
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const yoyo = createRoute({ getParentRoute: () => chat, path: "yoyo", component: Page });
  const router = createRouter({
    routeTree: root.addChildren([chat.addChildren([yoyo])]),
    history: createMemoryHistory({ initialEntries: ["/yoyo?view=models"] }),
    disableGlobalCatchBoundary: true,
  });
  const registry = AtomRegistry.make({ initialValues: [[localThreadsAtom, [conversation]]] });
  const app = (view: YoyoConnectionView) => (
    <RegistryContext.Provider value={registry}>
      <ShownView value={view}>
        <RouterProvider router={router as never} />
      </ShownView>
    </RegistryContext.Provider>
  );
  await using screen = await render(app(viewOf("bridge-first")), { router: false });
  const chooser = page.getByRole("button", { name: /^Project and conversation:/ });
  await userEvent.click(chooser);
  await userEvent.click(
    page
      .getByRole("region", { name: "Sample (topic)" })
      .getByRole("button", { name: "Only this project" }),
  );
  await expect.element(chooser).toHaveAccessibleName("Project and conversation: Sample (topic)");
  await userEvent.click(screen.getByText("Interface design", { exact: true }));
  await userEvent.click(screen.getByRole("radio", { name: "Use an external tool" }));
  const presetName = page.getByRole("textbox", { name: "Name of the preset" });
  await userEvent.click(screen.getByRole("button", { name: "Apply a preset" }));
  await userEvent.fill(presetName, "Evening");
  await userEvent.keyboard("{Escape}");

  const next = viewOf("bridge-second");
  await screen.rerender(app({ ...next, contexts: { repositories: [] }, targets: NO_TARGET_READS }));
  await screen.rerender(app(next));
  await expect.element(chooser).toHaveAccessibleName("Project and conversation: Sample (topic)");
  await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
  expect(write.mock.calls).toMatchObject([
    [{ instanceId: "bridge-second", target: { checkoutId: "bridge-second-topic" } }],
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Apply a preset" }));
  await expect.element(presetName).toHaveValue("Evening");
});
