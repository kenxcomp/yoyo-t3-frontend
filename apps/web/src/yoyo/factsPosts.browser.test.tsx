import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers, render, stubGlobal } from "../../test/render";
import { environmentPresentations } from "../state/presentation";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { localThreadsAtom } from "./connection/localThreads";
import { NO_TARGET_READS, type PublishedFacts, type YoyoSessionState } from "./connection/model";
import { bridgeContexts, capability, service } from "./connection/testkit/fixtures";
import type { YoyoModule } from "./shell/modules";
import { emptyRetry, retryRead } from "./testkit/businessPages";
import { YoyoRoute, type YoyoRouteConnection } from "./YoyoRoute";

const checkoutId = `${service.instanceId}-checkout`;
const threadId = "thread-recent";
const environmentId = EnvironmentId.make("environment-local");

const state: YoyoSessionState = {
  status: "ready",
  view: {
    instanceId: service.instanceId,
    capability,
    contexts: bridgeContexts(service.instanceId),
    checkoutKeys: new Map(),
    hub: { status: "missing", registration: "never", data: null, complete: true },
    groups: null,
    targets: {
      ...NO_TARGET_READS,
      retry: {
        ...retryRead({ ...emptyRetry, facts: { catalog: "ok", runs: "missing" } }),
        target: { module: "retry", checkoutId, threadId },
      },
      models: {
        target: { module: "models", checkoutId, threadId, taskId: null },
        status: "error",
        revision: null,
        complete: false,
        data: null,
      },
    },
    facts: "published",
  },
};

const conversation = {
  threadId,
  title: "Export conversation",
  folder: "/sample/export",
  usedAt: 1,
  isArchived: false,
  isWorking: false,
};

/** The real route on this machine, over a session that only takes facts. */
async function openRoute(view: YoyoModule, result: PublishedFacts) {
  const publishFacts = vi.fn<YoyoRouteConnection["actions"]["publishFacts"]>(async () => result);
  const refreshTargets = vi.fn(async () => {});
  const nothing = async () => {};
  const actions = {
    publishFacts,
    refreshTargets,
    setPageOpen: nothing,
    watchModule: nothing,
    watchTargets: nothing,
    refreshGroups: nothing,
  } as Partial<YoyoRouteConnection["actions"]> as YoyoRouteConnection["actions"];
  const registry = AtomRegistry.make({
    initialValues: [
      [localEnvironmentIdAtom, environmentId],
      [localThreadsAtom, [conversation]],
      [
        environmentPresentations.serverConfigsAtom,
        new Map([[environmentId, { environment: { serverVersion: "99.0.0" } }]]),
      ],
    ],
  });
  const root = createRootRoute();
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const yoyo = createRoute({
    getParentRoute: () => chat,
    path: "yoyo",
    component: () => <YoyoRoute connection={{ state, actions }} />,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat.addChildren([yoyo])]),
    history: createMemoryHistory({ initialEntries: [`/yoyo?view=${view}&thread=${threadId}`] }),
    disableGlobalCatchBoundary: true,
  });
  const screen = await render(
    <RegistryContext.Provider value={registry}>
      <RouterProvider router={router as never} />
    </RegistryContext.Provider>,
    { router: false },
  );
  return { screen, publishFacts, refreshTargets };
}

const onSupportedMac = () => {
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const bridge = stubGlobal("desktopBridge", { getLocalEnvironmentBootstraps: () => [] });
  return {
    [Symbol.dispose]: () => {
      platform.mockRestore();
      bridge[Symbol.dispose]();
    },
  };
};

/** The browser gives both events when the user comes back to a window. */
const comeBack = () => {
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
};

it("YX-02 the return to the window posts the facts once, and nothing after the page is gone", async () => {
  using _mac = onSupportedMac();
  using _timers = fakeTimers();
  const { screen, publishFacts } = await openRoute("retry", "published");
  await using _screen = screen;
  await expect.poll(() => publishFacts.mock.calls).toEqual([[{ checkoutId, threadId }]]);
  await vi.advanceTimersByTimeAsync(1_000);
  comeBack();
  expect(publishFacts).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(29_000);
  {
    using _hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    comeBack();
    expect(publishFacts).toHaveBeenCalledTimes(1);
  }
  const post = Promise.withResolvers<PublishedFacts>();
  publishFacts.mockReturnValueOnce(post.promise);
  comeBack();
  expect(publishFacts).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10_000);
  comeBack();
  expect(publishFacts).toHaveBeenCalledTimes(2);
  // The next one is 45 seconds after this one, and not after the first.
  post.resolve("published");
  await vi.advanceTimersByTimeAsync(44_000);
  expect(publishFacts).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(publishFacts).toHaveBeenCalledTimes(3);
  await screen.unmount();
  await vi.advanceTimersByTimeAsync(60_000);
  comeBack();
  expect(publishFacts).toHaveBeenCalledTimes(3);
});

it.each(["retry", "models"] as const)(
  "YX-02 Try again posts the facts as well as it reads (%s)",
  async (view) => {
    using _mac = onSupportedMac();
    using _timers = fakeTimers();
    const { screen, publishFacts, refreshTargets } = await openRoute(view, "catalog_only");
    await using _screen = screen;
    const again = screen.getByRole("button", { name: "Try again", exact: true });
    await expect.element(again).toBeVisible();
    expect(publishFacts).toHaveBeenCalledOnce();
    await userEvent.click(again.element());
    expect(refreshTargets).toHaveBeenCalledOnce();
    expect(publishFacts).toHaveBeenCalledTimes(2);
  },
);
