import {
  BridgeAdoptionPreparation,
  type AdoptionStep,
  type RetrySession,
} from "@t3tools/yoyo-link/retry";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import replies from "../../../../../packages/yoyo-link/src/modules.replies.json";
import { render, type Screen } from "../../../test/render";
import {
  candidate,
  choice,
  emptyRetry,
  instanceId,
  modelsRead,
  pageContext,
  recordedModels,
  recordedRetry,
  retryRead,
  retrySession,
  retryTarget,
  route,
  run,
  snapshot,
} from "../testkit/businessPages";
import { type Delivery, deliveryKey } from "../delivery/delivery";
import type { TargetModuleProps } from "../target/targetContext";
import type { AdoptionLook, AdoptionParams } from "../writes/write";
import { RetryModule } from "./RetryModule";

const click = (locator: { element: () => Element }) => userEvent.click(locator.element());

const target = { instanceId, target: retryTarget };
const hiddenModel = choice("private-model-identifier", "Hidden Model Display");
const identity = {
  model: hiddenModel.model,
  provider: "private-provider-identifier",
  threadId: "private-thread-identifier",
  effort: "private-effort",
};
const folder = "private-candidate-folder";
const summary = `Patch by ${hiddenModel.label}`;
const reason = `Could not merge work by ${hiddenModel.label}`;
const modelData = {
  ...recordedModels,
  catalogStatus: "ok" as const,
  catalog: [{ ...hiddenModel, provider: identity.provider }],
};
const button = (screen: Screen, name: string) => screen.getByRole("button", { name, exact: true });
const preparation = Schema.decodeSync(BridgeAdoptionPreparation)(replies["adopt-prepare"].data);

function prepared(params: AdoptionParams, number: number) {
  return {
    ...preparation,
    expected: `preview-revision-${number}`,
    confirmation: { ...preparation.confirmation, id: `confirmation-${number}` },
    preview: {
      ...preparation.preview,
      kind: params.kind,
      sessionId: params.sessionId,
      winnerId: params.winnerId ?? null,
      keepOthers: params.keepOthers ?? null,
      files: number,
    },
  };
}

function expectBlindDocument() {
  const terms = [...Object.values(identity), hiddenModel.label, folder, summary, reason];
  for (const term of terms) {
    expect(document.documentElement.outerHTML).not.toContain(term);
    expect(document.body.textContent).not.toContain(term);
    for (const role of ["button", "link", "radio", "img", "heading", "dialog", "switch"] as const) {
      expect(page.getByRole(role, { name: new RegExp(term, "i") }).query()).toBeNull();
    }
  }
}

it("YX-01 saves only the newest finished round by its run ID", async () => {
  const context = pageContext();
  const data = { ...emptyRetry, runs: [run(1), run(2), { ...run(3), status: "running" }] };
  await using screen = await render(
    <RetryModule {...context.props({ retry: retryRead(data) }, "new")} />,
  );
  expect(
    screen
      .getByText(
        "Repeats the request of this round. The new conversations get a summary, and the code starts as it is now.",
        { exact: true },
      )
      .element(),
  ).toBeVisible();
  await click(screen.getByRole("radio", { name: "Round 1", exact: true }));
  expect(button(screen, "Save this moment first").query()).toBeNull();
  await click(screen.getByRole("radio", { name: "Round 2", exact: true }));
  await click(button(screen, "Save this moment first"));
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Name of this moment" }).element(),
    "Before export",
  );
  await click(button(screen, "Save"));
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...target,
        module: "retry",
        change: {
          action: "snapshot.create",
          params: { anchor: { type: "run", runId: "run-2" }, label: "Before export" },
          seen: data,
        },
      },
    ],
  ]);
});

it("YX-02 never calls a conversation empty before the bridge has its rounds", async () => {
  const context = pageContext();
  const empty = (screen: Screen) =>
    screen.getByRole("heading", { name: "Start over from here when a result isn't right" });
  const unknown = { ...emptyRetry, facts: { catalog: "ok", runs: "missing" } } as const;
  await using screen = await render(
    <RetryModule {...context.props({ retry: retryRead(unknown) }, null, { facts: "pending" })} />,
  );
  await expect.element(screen.getByLabelText("Connecting")).toBeInTheDocument();
  expect(empty(screen).query()).toBeNull();
  await screen.rerender(<RetryModule {...context.props({ retry: retryRead(emptyRetry) })} />);
  await expect.element(empty(screen)).toBeVisible();
});

it("YX-03 sends the edited visible text and extra request when retrying from a saved moment", async () => {
  const context = pageContext();
  const saved = snapshot("run-1");
  const data = { ...emptyRetry, runs: [run(1), run(2)], snapshots: [saved] };
  const catalog = {
    ...recordedModels,
    catalogStatus: "ok" as const,
    catalog: [choice("retry-model", "Retry Model")],
  };
  const localRounds = new Map([
    ["run-1", { text: "Old saved moment request", hasAttachments: false }],
    ["run-2", { text: "Rework export", hasAttachments: true }],
  ]);
  const view = (part: string) => (
    <RetryModule
      {...context.props({ retry: retryRead(data), models: modelsRead(catalog) }, part, {
        localRounds,
      })}
    />
  );
  await using screen = await render(view("new"));
  await click(screen.getByRole("button", { name: /Before export/ }));
  expect(
    screen
      .getByText("The code goes back to the moment you saved. Your present changes are kept.", {
        exact: true,
      })
      .element(),
  ).toBeVisible();
  await click(button(screen, "Retry from here"));
  await screen.rerender(view("pick"));
  const request = screen.getByRole("textbox", { name: "What should be done again" });
  expect(request.element()).toHaveValue("Rework export");
  expect(screen.getByText("Images and files are not taken along.").element()).toBeVisible();
  await userEvent.fill(request.element(), "  Export as JSON  ");
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Anything to add? Optional" }).element(),
    "  Keep headers  ",
  );
  await click(screen.getByRole("checkbox", { name: /Retry Model/ }));
  expect(context.targetActions.planRetry).not.toHaveBeenCalled();
  await click(button(screen, "Retry with 1 model"));
  expect(context.targetActions.planRetry.mock.calls).toEqual([
    [
      {
        ...target,
        folder: "/sample/export",
        seen: data,
        start: { snapshotId: saved.snapshotId },
        candidates: [route("retry-model")],
        prompt: "Export as JSON\n\nKeep headers",
        blind: false,
      },
    ],
  ]);
});

it("YX-05 withholds identity and free text across reload and failed adoption until the result is revealed", async () => {
  const context = pageContext();
  const hidden = {
    ...retrySession,
    candidates: [{ ...candidate, summary }, retrySession.candidates[1]!],
  };
  const revealed = {
    ...hidden,
    revealed: true,
    outcome: "merged" as const,
    winnerId: candidate.candidateId,
    adoption: { state: "adopted" as const, cleanup: null, offers: [] },
    candidates: [{ ...candidate, ...identity, summary }, hidden.candidates[1]!],
  };
  const view = (session: RetrySession, key: string) => (
    <RetryModule
      key={key}
      {...context.props(
        {
          retry: retryRead({ ...recordedRetry, sessions: [session] }),
          models: modelsRead(modelData),
        },
        `session:${session.sessionId}`,
      )}
    />
  );
  const params = {
    kind: "adopt",
    sessionId: hidden.sessionId,
    winnerId: candidate.candidateId,
    keepOthers: true,
  } as const;
  context.targetActions.prepareAdoption.mockResolvedValue({
    status: "prepared",
    prepared: prepared(params, 3),
  });
  context.targetActions.write.mockResolvedValue({
    status: "failed",
    reason: "owner_failed",
    result: { state: "unchanged", sessionId: hidden.sessionId, outcome: null },
    leftovers: [reason],
  });
  context.targetActions.loadFiles.mockResolvedValue({
    isComplete: true,
    files: [
      { path: "src/export.ts", change: "modified", added: 2, removed: 1 },
      { path: `${folder}/${hiddenModel.label}.txt`, change: "added", added: 3, removed: 0 },
    ],
  });
  await using screen = await render(view(hidden, "first"));
  expect(
    screen
      .getByRole("heading", { level: 1, name: "2 results are ready. Which one do you want?" })
      .element(),
  ).toBeVisible();
  expectBlindDocument();
  await click(screen.getByRole("radio", { name: "Option A", exact: true }));
  await click(button(screen, "See changes").first());
  expect(context.targetActions.loadFiles.mock.calls).toEqual([
    [{ target: retryTarget, sessionId: hidden.sessionId, candidateId: candidate.candidateId }],
  ]);
  expect(
    screen.getByText("1 new file. Its name appears when the models are revealed.").element(),
  ).toBeVisible();
  expect(screen.getByText("src/export.ts", { exact: true }).element()).toBeVisible();
  expectBlindDocument();
  await screen.rerender(view(hidden, "reloaded"));
  expectBlindDocument();
  await click(screen.getByRole("radio", { name: "Option A", exact: true }));
  await click(button(screen, "Adopt Option A"));
  await click(button(screen, "Merge into the current code"));
  expect(context.targetActions.write).toHaveBeenCalledOnce();
  expectBlindDocument();
  context.targetActions.prepareAdoption.mockResolvedValueOnce({ status: "refused", reason });
  await click(button(screen, "Adopt Option A"));
  expect(context.targetActions.prepareAdoption).toHaveBeenCalledTimes(2);
  expectBlindDocument();
  await screen.rerender(view(revealed, "reloaded"));
  expect(
    screen.getByRole("heading", { level: 1, name: "Option A adopted" }).element(),
  ).toBeVisible();
  expect(screen.getByText(new RegExp(`${hiddenModel.label} made them`)).element()).toBeVisible();
});

it("YX-06 adopts only the shown preparation and requires fresh confirmation after expiry and change", async () => {
  const context = pageContext();
  const first = {
    kind: "adopt",
    sessionId: retrySession.sessionId,
    winnerId: candidate.candidateId,
    keepOthers: true,
  } as const;
  const revised = { ...first, keepOthers: false };
  const previews = [
    prepared(first, 2),
    prepared(revised, 3),
    prepared(revised, 4),
    prepared(revised, 5),
  ];
  for (const preview of previews)
    context.targetActions.prepareAdoption.mockResolvedValueOnce({
      status: "prepared",
      prepared: preview,
    });
  context.targetActions.write
    .mockResolvedValueOnce({ status: "unconfirmed" })
    .mockResolvedValueOnce({ status: "changed" })
    .mockResolvedValueOnce({ status: "done", result: null });
  await using screen = await render(
    <RetryModule {...context.props({ retry: retryRead(recordedRetry) })} />,
  );
  await click(screen.getByRole("radio", { name: "Option A", exact: true }));
  await click(button(screen, "Adopt Option A"));
  await click(screen.getByRole("switch", { name: "Keep the others" }));
  expect(context.targetActions.prepareAdoption.mock.calls).toEqual([
    [{ ...target, params: first }],
    [{ ...target, params: revised }],
  ]);
  expect(context.targetActions.write).not.toHaveBeenCalled();
  for (const step of [
    { count: 1, files: 4, message: "A minute has passed. Confirm once more." },
    { count: 2, files: 5, message: "The code or the result has changed. Look at it again." },
  ]) {
    await click(button(screen, "Merge into the current code"));
    expect(context.targetActions.write).toHaveBeenCalledTimes(step.count);
    expect(screen.getByRole("status").element()).toHaveTextContent(step.message);
    expect(screen.getByText(new RegExp(`Merges ${step.files} files`)).element()).toBeVisible();
  }
  await click(button(screen, "Merge into the current code"));
  expect(context.targetActions.prepareAdoption.mock.calls).toEqual(
    [first, revised, revised, revised].map((params) => [{ ...target, params }]),
  );
  expect(context.targetActions.write.mock.calls).toEqual(
    previews.slice(1).map((preview) => [
      {
        ...target,
        module: "retry",
        change: { action: "adopt.confirm", params: revised, prepared: preview },
      },
    ]),
  );

  const ended = {
    ...retrySession,
    outcome: "selected" as const,
    winnerId: candidate.candidateId,
    adoption: { state: "adopted" as const, offers: [], cleanup: null },
  };
  await screen.rerender(
    <RetryModule
      {...context.props({ retry: retryRead({ ...recordedRetry, sessions: [ended] }) })}
    />,
  );
  await expect.element(screen.getByRole("heading", { name: "Option A adopted" })).toBeVisible();
});

const steps = [
  ["resume", "Continue"],
  ["cancel", "Cancel"],
  ["finalize", "They are in, keep them"],
  ["abandon", "They don't count, end this"],
  ["cleanup", "Clean up again"],
] as const satisfies ReadonlyArray<readonly [AdoptionStep, string]>;

it.each([
  ["resumable", null, ["cancel", "resume"]],
  ["uncertain", null, ["finalize", "abandon"]],
  ["adopted", "merged", ["cleanup"]],
  ["ended_otherwise", "all_rejected", []],
] as const)(
  "YX-07 %s shows exactly the offered steps and confirms each one separately",
  async (state, outcome, offers) => {
    const context = pageContext();
    const session = {
      ...retrySession,
      blind: false,
      revealed: true,
      outcome,
      winnerId: candidate.candidateId,
      adoption: {
        state,
        offers: [...offers, "future-step"],
        cleanup: { state: "incomplete" as const, cleaned: [], retained: ["c2"] },
      },
    };
    const view = (key: string) => (
      <RetryModule
        key={key}
        {...context.props(
          { retry: retryRead({ ...recordedRetry, sessions: [session] }) },
          `session:${session.sessionId}`,
        )}
      />
    );
    await using screen = await render(view("steps"));
    const heading = {
      resumable: "The adoption stopped halfway",
      uncertain: "It isn't clear whether the changes are in your code",
      adopted: / adopted$/,
      ended_otherwise: "No result was adopted",
    }[state];
    expect(screen.getByRole("heading", { level: 1, name: heading }).element()).toBeVisible();
    const available = steps.filter(([kind]) => offers.some((offer) => offer === kind));
    for (const [kind, name] of steps) {
      if (offers.some((offer) => offer === kind))
        expect(button(screen, name).element()).toBeVisible();
      else expect(button(screen, name).query()).toBeNull();
    }
    const ordered = offers.map((kind) =>
      button(screen, available.find(([id]) => id === kind)![1]).element(),
    );
    if (ordered.length === 2)
      expect(
        ordered[0]!.compareDocumentPosition(ordered[1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(screen.getByText("future-step", { exact: true }).query()).toBeNull();
    for (const [index, [kind, name]] of available.entries()) {
      await screen.rerender(view(kind));
      const params = { kind, sessionId: session.sessionId };
      const preview = prepared(params, index + 1);
      context.targetActions.prepareAdoption.mockResolvedValueOnce({
        status: "prepared",
        prepared: preview,
      });
      await click(button(screen, name));
      expect(context.targetActions.prepareAdoption).toHaveBeenLastCalledWith({ ...target, params });
      expect(context.targetActions.write).toHaveBeenCalledTimes(index);
      await click(button(screen, "Confirm"));
      expect(context.targetActions.write).toHaveBeenLastCalledWith({
        ...target,
        module: "retry",
        change: { action: "adopt.confirm", params, prepared: preview },
      });
      expect(context.targetActions.write).toHaveBeenCalledTimes(index + 1);
    }
  },
);

it("YX-03 keeps the thirteenth model out of the selected combination", async () => {
  const context = pageContext();
  const data = { ...emptyRetry, runs: [run(1)] };
  const catalog = Array.from({ length: 13 }, (_, index) =>
    choice(`entry-${index + 1}`, `Model ${index + 1}`),
  );
  const models = { ...recordedModels, catalogStatus: "ok" as const, catalog };
  const localRounds = new Map([["run-1", { text: "Export the report", hasAttachments: false }]]);
  await using screen = await render(
    <RetryModule
      {...context.props({ retry: retryRead(data), models: modelsRead(models) }, "pick", {
        localRounds,
      })}
    />,
  );
  // Nothing is suggested, so the whole catalog is open, and it stays open after the first pick.
  for (const model of catalog.slice(0, 12)) {
    await click(page.getByRole("checkbox", { name: model.label, exact: true }));
  }
  const last = page.getByRole("checkbox", { name: "Model 13", exact: true }).element();
  expect(last.matches(":disabled,[aria-disabled=true]")).toBe(true);
  expect(page.getByText("12 models at most", { exact: true }).element()).toBeVisible();
  await userEvent.keyboard("{Escape}");
  expect(context.targetActions.planRetry).not.toHaveBeenCalled();
  await click(button(screen, "Retry with 12 models"));
  expect(context.targetActions.planRetry.mock.calls).toEqual([
    [
      {
        ...target,
        folder: "/sample/export",
        seen: data,
        start: { runId: "run-1" },
        candidates: catalog.slice(0, 12).map((model) => route(model.model)),
        blind: false,
        prompt: "Export the report",
      },
    ],
  ]);
});

const unknownRounds = { ...emptyRetry, facts: { catalog: "ok", runs: "missing" } } as const;
const localRound = new Map([["run-2", { text: "Rework export", hasAttachments: false }]]);

it.each([
  [null, "catalog_only"],
  [null, "unavailable"],
  ["pick", "catalog_only"],
  ["pick", "unavailable"],
] as const)(
  "YX-02 rounds that can't be read are neither empty nor waited for (%s, %s)",
  async (part, facts) => {
    const context = pageContext();
    const saved = { ...unknownRounds, snapshots: part === null ? [] : [snapshot("run-1")] };
    const models = modelsRead({
      ...recordedModels,
      catalogStatus: "ok",
      catalog: [choice("alpha")],
    });
    await using screen = await render(
      <RetryModule
        {...context.props({ retry: retryRead(saved), models }, part, {
          facts,
          localRounds: localRound,
        })}
      />,
    );
    await expect
      .element(
        screen.getByRole("heading", {
          name: "The rounds of this conversation can't be read right now.",
        }),
      )
      .toBeVisible();
    await click(button(screen, "Try again"));
    expect(context.actions.refresh).toHaveBeenCalledOnce();
    // The rounds arrive, and the page for the models begins with the newest one.
    const data = { ...emptyRetry, runs: [run(1), run(2)], snapshots: saved.snapshots };
    await screen.rerender(
      <RetryModule
        {...context.props({ retry: retryRead(data), models }, part, { localRounds: localRound })}
      />,
    );
    if (part === null) {
      await expect.element(screen.getByRole("radio", { name: /^Round 2/ })).toBeVisible();
      return;
    }
    const request = screen.getByRole("textbox", { name: "What should be done again" });
    await expect.element(request).toHaveValue("Rework export");
    // It stays there when the rounds are lost again.
    await userEvent.fill(request.element(), "Rework the import");
    await screen.rerender(
      <RetryModule
        {...context.props({ retry: retryRead(saved), models }, part, {
          facts,
          localRounds: localRound,
        })}
      />,
    );
    await expect.element(button(screen, "Try again")).not.toBeInTheDocument();
  },
);

it.each([
  [null, "unavailable"],
  [null, "catalog_only"],
  ["pick", "unavailable"],
] as const)(
  "YX-02 a conversation whose rounds nobody has loaded is not called empty (%s, %s)",
  async (part, facts) => {
    const context = pageContext();
    const snapshots = part === null ? [] : [snapshot("run-1")];
    const retry = retryRead({ ...unknownRounds, snapshots });
    await using screen = await render(
      <RetryModule {...context.props({ retry }, part, { facts, localRounds: new Map() })} />,
    );
    const unread = screen.getByRole("heading", {
      name: "The rounds of this conversation can't be read right now.",
    });
    await expect.element(unread).toBeVisible();
    // With nothing to send, the conversation has no rounds, and the page can say so.
    await screen.rerender(
      <RetryModule
        {...context.props({ retry }, part, { facts: "nothing", localRounds: new Map() })}
      />,
    );
    await expect.element(unread).not.toBeInTheDocument();
  },
);

it("YX-01 a saved moment can't get a name that the page keeps for automatic copies", async () => {
  const context = pageContext();
  const data = { ...emptyRetry, runs: [run(1)] };
  await using screen = await render(
    <RetryModule {...context.props({ retry: retryRead(data) }, "new")} />,
  );
  await click(button(screen, "Save this moment first"));
  const name = screen.getByRole("textbox", { name: "Name of this moment" });
  await userEvent.fill(name.element(), " Auto (mine)");
  await expect.element(button(screen, "Save")).toBeDisabled();
  expect(screen.getByText(/are kept for automatic copies/).element()).toBeVisible();
  await userEvent.fill(name.element(), "Automatic export");
  await expect.element(button(screen, "Save")).toBeEnabled();
});

it("YX-04 a message that the look has not found can be sent again", async () => {
  const context = pageContext();
  const { sessionId } = retrySession;
  const waiting = {
    ...retrySession,
    candidates: retrySession.candidates.map((row) => ({ ...row, status: "pending" as const })),
  };
  const key = deliveryKey.retry({ threadId: retryTarget.threadId, sessionId });
  const lost = (canEnterAgain: boolean): Delivery => ({
    key,
    kind: "retry",
    about: { retrySession: sessionId },
    attempt: 1,
    threadId: retryTarget.threadId,
    text: null,
    phase: { status: "unknown", canEnterAgain },
  });
  const view = (canEnterAgain: boolean) => (
    <RetryModule
      {...context.props(
        { retry: retryRead({ ...emptyRetry, runs: [run(1)], sessions: [waiting] }) },
        `session:${sessionId}`,
        { deliveries: new Map([[key, lost(canEnterAgain)]]) },
      )}
    />
  );
  await using screen = await render(view(false));
  await expect.element(button(screen, "Start")).toBeDisabled();
  await screen.rerender(view(true));
  await click(button(screen, "Start"));
  expect(context.targetActions.startRetry).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sessionId, shownAttempt: 1 }),
  );
});

it.each([
  { part: "pick", locked: ["Retry with 1 model"] },
  { part: null, locked: ["Retry from here", "Save this moment first"] },
])(
  "YX-04 a plan without an answer can be looked at again and stays locked ($part)",
  async ({ part, locked }) => {
    const context = pageContext();
    const data = { ...emptyRetry, runs: [run(1)] };
    const models = modelsRead({
      ...recordedModels,
      catalogStatus: "ok",
      catalog: [choice("alpha")],
    });
    const threads = new Set([retryTarget.threadId]);
    const view = (
      unansweredPlans: ReadonlySet<string>,
      openPlans: ReadonlySet<string> = threads,
    ) => (
      <RetryModule
        {...context.props({ retry: retryRead(data), models }, part, {
          openPlans,
          unansweredPlans,
          localRounds: new Map([["run-1", { text: "Export the report", hasAttachments: false }]]),
        })}
      />
    );
    const look = Promise.withResolvers<void>();
    context.targetActions.lookAtPlan.mockReturnValueOnce(look.promise);
    await using screen = await render(view(new Set(["another-conversation"])));
    if (part === "pick") await click(screen.getByRole("checkbox", { name: /alpha/ }));
    const checking = screen.getByText("Checking the result…", { exact: true });
    const unclear = screen.getByText("It isn't clear whether this took effect.", { exact: true });
    await expect.element(checking).toBeVisible();
    expect(button(screen, "Look again").query()).toBeNull();
    await screen.rerender(view(threads));
    await expect.element(unclear).toBeVisible();
    expect(checking.query()).toBeNull();
    await click(button(screen, "Look again"));
    expect(context.targetActions.lookAtPlan.mock.calls).toEqual([[retryTarget.threadId]]);
    await expect.element(checking).toBeVisible();
    expect(button(screen, "Look again").query()).toBeNull();
    for (const name of locked) await expect.element(button(screen, name)).toBeDisabled();
    look.resolve();
    await expect.element(unclear).toBeVisible();
    await screen.rerender(view(new Set(), new Set()));
    for (const name of locked) await expect.element(button(screen, name)).toBeEnabled();
    expect(checking.query()).toBeNull();
    expect(unclear.query()).toBeNull();
    expect(context.targetActions.planRetry).not.toHaveBeenCalled();
  },
);

const waitingText = "T3 Code doesn't know the rounds of this conversation yet.";
const unreadText = "The rounds of this conversation can't be read right now.";
const goneText = "This moment is no longer here. Choose another round.";
const says = (screen: Screen, text: string) => screen.getByText(text, { exact: true });

const knownRound = { ...emptyRetry, runs: [run(1)] };
it.each([
  { page: "not read", read: null, part: null, facts: "published", shows: "" },
  { page: "waiting", read: retryRead(unknownRounds), part: null, facts: "pending", shows: "" },
  {
    page: "unread",
    read: retryRead(unknownRounds),
    part: null,
    facts: "unavailable",
    shows: unreadText,
  },
  {
    page: "unread for the models",
    read: retryRead(unknownRounds),
    part: "pick",
    facts: "catalog_only",
    shows: unreadText,
  },
  {
    page: "damaged records",
    read: { ...retryRead(), status: "damaged" as const, data: null },
    part: null,
    facts: "published",
    shows: "The records of the retries can't be read.",
  },
  {
    page: "unreadable records",
    read: { ...retryRead(), complete: false },
    part: null,
    facts: "published",
    shows: "The records of the retries can't be read.",
  },
  {
    page: "empty",
    read: retryRead(),
    part: null,
    facts: "published",
    shows: "Start over from here when a result isn't right",
  },
  {
    page: "moment",
    read: retryRead(knownRound),
    part: null,
    facts: "published",
    shows: "Which round do you want to go back to?",
  },
  {
    page: "pick",
    read: retryRead(knownRound),
    part: "pick",
    facts: "published",
    shows: "Which models should try again?",
  },
] as const)(
  "YX-04 the way out of an open plan is there once on every page without a session ($page)",
  async ({ read, part, facts, shows }) => {
    const context = pageContext();
    const { threadId } = retryTarget;
    const plans = new Set([threadId]);
    const view = (overrides: Partial<TargetModuleProps>) => (
      <RetryModule {...context.props({ retry: read }, part, { facts, ...overrides })} />
    );
    await using screen = await render(view({ openPlans: plans, unansweredPlans: plans }));
    if (shows === "") {
      await expect.element(screen.getByLabelText("Connecting")).toBeInTheDocument();
    } else {
      await expect.element(screen.getByRole("heading", { name: shows, exact: true })).toBeVisible();
    }
    const again = button(screen, "Look again");
    await expect.element(again).toBeVisible();
    expect(again.elements()).toHaveLength(1);
    await click(again);
    expect(context.targetActions.lookAtPlan.mock.calls).toEqual([[threadId]]);
    // A plan of this window itself is an open write, and it needs its way out here too.
    await screen.rerender(
      view({ writes: new Map([["retry", { action: "session.plan", phase: "unknown" }]]) }),
    );
    await expect.element(again).toBeVisible();
    expect(again.elements()).toHaveLength(1);
    await click(again);
    expect(context.targetActions.lookAtWrite.mock.calls).toEqual([["retry"]]);
    expect(context.targetActions.planRetry).not.toHaveBeenCalled();
  },
);

it.each(["pending", "catalog_only", "unavailable"] as const)(
  "YX-02 a saved moment is not chosen by itself before the rounds are known (%s)",
  async (facts) => {
    const context = pageContext();
    const snapshots = [snapshot("run-1")];
    const old = {
      ...unknownRounds,
      snapshots,
      sessions: [{ ...retrySession, outcome: "cancelled" as const }],
    };
    await using screen = await render(
      <RetryModule {...context.props({ retry: retryRead(old) }, null, { facts })} />,
    );
    await expect
      .element(says(screen, facts === "pending" ? waitingText : unreadText))
      .toBeVisible();
    expect(screen.getByRole("radiogroup").query()).toBeNull();
    expect(button(screen, "Retry from here").query()).toBeNull();
    expect(screen.getByText(/The code goes back to the moment you saved/).query()).toBeNull();
    expect(screen.getByRole("button", { name: /2 models/ }).element()).toBeVisible();
    if (facts === "pending") expect(button(screen, "Try again").query()).toBeNull();
    else {
      await click(button(screen, "Try again"));
      expect(context.actions.refresh).toHaveBeenCalledOnce();
    }
    // The rounds arrive, and the newest one is the default.
    const data = { ...old, facts: emptyRetry.facts, runs: [run(1), run(2)] };
    await screen.rerender(<RetryModule {...context.props({ retry: retryRead(data) })} />);
    const newest = screen.getByRole("radio", { name: "Round 2", exact: true });
    await expect.element(newest).toBeChecked();
    expect(says(screen, waitingText).query()).toBeNull();
    expect(says(screen, unreadText).query()).toBeNull();
    // An explicit choice works also without the rounds.
    await screen.rerender(
      <RetryModule {...context.props({ retry: retryRead(old) }, null, { facts })} />,
    );
    await click(screen.getByRole("button", { name: /Before export/ }));
    await click(button(screen, "Retry from here"));
    expect(context.actions.go).toHaveBeenCalledExactlyOnceWith("retry", {
      thread: retryTarget.threadId,
      part: "pick",
    });
  },
);

it("YX-02 the page for the models takes its first round only from the first publication for it", async () => {
  const context = pageContext();
  const localRounds = new Map([
    ["run-1", { text: "Old request", hasAttachments: false }],
    ["run-2", { text: "Newest request", hasAttachments: false }],
  ]);
  const view = (runs: ReadonlyArray<number>, facts: "pending" | "published") => (
    <RetryModule
      {...context.props({ retry: retryRead({ ...emptyRetry, runs: runs.map(run) }) }, "pick", {
        facts,
        localRounds,
      })}
    />
  );
  await using screen = await render(view([1], "pending"));
  await expect.element(screen.getByLabelText("Connecting")).toBeInTheDocument();
  await screen.rerender(view([1, 2], "pending"));
  await screen.rerender(view([1, 2], "published"));
  const request = screen.getByRole("textbox", { name: "What should be done again" });
  await expect.element(request).toHaveValue("Newest request");
});

it("YX-02 a chosen round is not called gone while the rounds are not known", async () => {
  const context = pageContext();
  const known = { ...emptyRetry, runs: [run(1), run(2)] };
  const view = (
    data: typeof emptyRetry,
    part: string,
    facts: "pending" | "published" | "unavailable" = "published",
  ) => <RetryModule {...context.props({ retry: retryRead(data) }, part, { facts })} />;
  await using screen = await render(view(known, "new"));
  const first = screen.getByRole("radio", { name: "Round 1", exact: true });
  await expect.element(first).toBeInTheDocument();
  await click(first);
  await click(button(screen, "Retry from here"));
  const lost = { ...unknownRounds, snapshots: [snapshot("run-1")] };
  await screen.rerender(view(lost, "pick", "unavailable"));
  await expect.element(says(screen, unreadText)).toBeVisible();
  expect(says(screen, goneText).query()).toBeNull();
  await screen.rerender(view(lost, "pick", "pending"));
  await expect.element(says(screen, waitingText)).toBeVisible();
  expect(says(screen, goneText).query()).toBeNull();
  await screen.rerender(view({ ...known, runs: [run(2)] }, "pick"));
  await expect.element(says(screen, goneText)).toBeVisible();
});

const lostPlan = () => {
  const context = pageContext();
  const { threadId } = retryTarget;
  const models = modelsRead({ ...recordedModels, catalogStatus: "ok", catalog: [choice("alpha")] });
  const data = { ...emptyRetry, runs: [run(1)] };
  const foreign = { ...retrySession, sessionId: "a-foreign-session", outcome: null };
  context.targetActions.planRetry.mockResolvedValue({ status: "unknown" });
  const view = (overrides: Partial<TargetModuleProps>, sessions = [foreign]) => (
    <RetryModule
      {...context.props({ retry: retryRead({ ...data, sessions }), models }, "pick", {
        localRounds: new Map([["run-1", { text: "Export the report", hasAttachments: false }]]),
        ...overrides,
      })}
    />
  );
  return { context, threadId, view };
};
const unclearText = "It isn't clear whether this took effect.";
const noRecordText = "No record of this retry was found. Try again if you need to.";
const preparedText = "The retry was prepared after all.";

it("YX-04 a lost plan leads only to the session of its own record", async () => {
  const { context, threadId, view } = lostPlan();
  await using screen = await render(view({}, []));
  await click(screen.getByRole("checkbox", { name: /alpha/ }));
  await click(button(screen, "Retry with 1 model"));
  // Another retry of this conversation comes from the chat, and one of another is settled.
  const elsewhere = ["another-conversation", { is: "session", sessionId: "elsewhere" }] as const;
  await screen.rerender(view({ settledPlans: new Map([elsewhere]) }));
  await expect.element(says(screen, unclearText)).toBeVisible();
  expect(button(screen, "Go to this retry").query()).toBeNull();
  await screen.rerender(view({ settledPlans: new Map([[threadId, { is: "no_record" }]]) }));
  await expect.element(says(screen, noRecordText)).toBeVisible();
  expect(button(screen, "Go to this retry").query()).toBeNull();
  await screen.rerender(
    view({ settledPlans: new Map([[threadId, { is: "session", sessionId: "own-session" }]]) }),
  );
  await expect.element(says(screen, preparedText)).toBeVisible();
  await click(button(screen, "Go to this retry"));
  expect(context.actions.go).toHaveBeenCalledExactlyOnceWith("retry", {
    thread: threadId,
    part: "session:own-session",
  });
});

it("YX-04 a look that finds a refusal is the only one to say how the plan ended", async () => {
  const { context, threadId, view } = lostPlan();
  const outcome = { status: "refused", reason: null } as const;
  context.targetActions.lookAtWrite.mockResolvedValue(outcome);
  await using screen = await render(view({}));
  await click(screen.getByRole("checkbox", { name: /alpha/ }));
  await click(button(screen, "Retry with 1 model"));
  await screen.rerender(
    view({ writes: new Map([["retry", { action: "session.plan", phase: "unknown" }]]) }),
  );
  await click(button(screen, "Look again"));
  await screen.rerender(view({ settledPlans: new Map([[threadId, { is: "ended", outcome }]]) }));
  const refusal = says(screen, "This isn't possible. Nothing was changed.");
  await expect.element(refusal).toBeVisible();
  expect(refusal.elements()).toHaveLength(1);
  for (const text of [noRecordText, preparedText, unclearText]) {
    expect(says(screen, text).query()).toBeNull();
  }
});

it("YX-04 the failure of another change does not hide how the lost plan has ended", async () => {
  const { context, threadId, view } = lostPlan();
  context.targetActions.lookAtWrite.mockResolvedValue({
    status: "failed",
    reason: "interrupted",
    result: null,
    leftovers: [],
  });
  await using screen = await render(view({}));
  await click(screen.getByRole("checkbox", { name: /alpha/ }));
  await click(button(screen, "Retry with 1 model"));
  await screen.rerender(
    view({ writes: new Map([["retry", { action: "combo.save", phase: "unknown" }]]) }),
  );
  await click(button(screen, "Look again"));
  await screen.rerender(
    view({ settledPlans: new Map([[threadId, { is: "session", sessionId: "own-session" }]]) }),
  );
  await expect.element(says(screen, preparedText)).toBeVisible();
  await expect.element(button(screen, "Go to this retry")).toBeVisible();
});

it("YX-04 a plan and another change that failed alike both keep their own details", async () => {
  const { context, threadId, view } = lostPlan();
  const failed = { status: "failed", reason: "owner_failed", result: null } as const;
  context.targetActions.lookAtWrite.mockResolvedValue({ ...failed, leftovers: ["combination"] });
  await using screen = await render(view({}));
  await click(screen.getByRole("checkbox", { name: /alpha/ }));
  await click(button(screen, "Retry with 1 model"));
  await screen.rerender(
    view({ writes: new Map([["retry", { action: "combo.save", phase: "unknown" }]]) }),
  );
  await click(button(screen, "Look again"));
  const outcome = { ...failed, leftovers: ["copy-of-the-plan"] };
  await screen.rerender(view({ settledPlans: new Map([[threadId, { is: "ended", outcome }]]) }));
  await expect.element(screen.getByText("copy-of-the-plan")).toBeInTheDocument();
  await expect.element(screen.getByText("combination", { exact: true })).toBeInTheDocument();
});

it("YX-04 another change without an answer does not take the way out of an open plan", async () => {
  const { context, threadId, view } = lostPlan();
  await using screen = await render(
    view({
      openPlans: new Set([threadId]),
      unansweredPlans: new Set([threadId]),
      writes: new Map([["retry", { action: "combo.save", phase: "unknown" }]]),
    }),
  );
  await expect.element(button(screen, "Look again").first()).toBeVisible();
  expect(button(screen, "Look again").elements()).toHaveLength(2);
  for (const look of button(screen, "Look again").elements()) await userEvent.click(look);
  expect(context.targetActions.lookAtPlan).toHaveBeenCalledExactlyOnceWith(threadId);
  expect(context.targetActions.lookAtWrite).toHaveBeenCalledExactlyOnceWith("retry");
});

it("YX-04 a refusal that no click has asked for is said by the page", async () => {
  const { threadId, view } = lostPlan();
  await using screen = await render(view({}));
  await click(screen.getByRole("checkbox", { name: /alpha/ }));
  await click(button(screen, "Retry with 1 model"));
  await expect.element(says(screen, unclearText)).toBeVisible();
  const outcome = { status: "refused", reason: null } as const;
  await screen.rerender(view({ settledPlans: new Map([[threadId, { is: "ended", outcome }]]) }));
  await expect.element(says(screen, "This isn't possible. Nothing was changed.")).toBeVisible();
  expect(says(screen, unclearText).query()).toBeNull();
});

it("YX-04 the end of an open plan is said also without the click, until the user follows it", async () => {
  const { context, threadId, view } = lostPlan();
  const open = new Set([threadId]);
  const settledPlans = new Map([[threadId, { is: "session", sessionId: "own-session" } as const]]);
  await using screen = await render(view({ openPlans: open }));
  expect(says(screen, preparedText).query()).toBeNull();
  // The end is known before the new data is on the page.
  await screen.rerender(view({ openPlans: open, settledPlans }));
  await expect.element(says(screen, "Checking the result…")).toBeVisible();
  expect(says(screen, preparedText).query()).toBeNull();
  await screen.rerender(view({ settledPlans }));
  await expect.element(says(screen, preparedText)).toBeVisible();
  const elsewhere = (
    <RetryModule {...context.props({ retry: retryRead(knownRound) }, "new", { settledPlans })} />
  );
  await screen.rerender(elsewhere);
  await screen.rerender(view({ settledPlans }));
  await expect.element(says(screen, preparedText)).toBeVisible();
  await click(button(screen, "Go to this retry"));
  expect(context.actions.go).toHaveBeenCalledExactlyOnceWith("retry", {
    thread: threadId,
    part: "session:own-session",
  });
  await screen.rerender(elsewhere);
  await screen.rerender(view({ settledPlans }));
  await expect.element(screen.getByRole("checkbox", { name: /alpha/ })).toBeVisible();
  expect(says(screen, preparedText).query()).toBeNull();
});

it("YX-04 the end of an earlier plan goes when the user plans again", async () => {
  const { context, threadId, view } = lostPlan();
  context.targetActions.planRetry.mockResolvedValue({ status: "working" });
  const settledPlans = new Map([[threadId, { is: "no_record" } as const]]);
  await using screen = await render(view({ settledPlans }));
  await expect.element(says(screen, noRecordText)).toBeVisible();
  await click(screen.getByRole("checkbox", { name: /alpha/ }));
  await click(button(screen, "Retry with 1 model"));
  await expect
    .element(says(screen, "The conversation is working. Wait until it stops."))
    .toBeVisible();
  expect(says(screen, noRecordText).query()).toBeNull();
});

/** The same page while its conversation works, or not. */
const adoptionPage = (session: RetrySession) => {
  const context = pageContext();
  const view = (isWorking: boolean) => {
    const props = context.props({ retry: retryRead({ ...recordedRetry, sessions: [session] }) });
    const shown = props.shown!;
    const conversation = { ...shown.conversation!, isWorking };
    return <RetryModule {...props} shown={{ ...shown, conversation }} />;
  };
  return { context, view };
};

it("YX-06 a result can't be merged while the conversation works", async () => {
  const { context, view } = adoptionPage(retrySession);
  const params = { kind: "adopt", sessionId: retrySession.sessionId } as const;
  context.targetActions.prepareAdoption.mockResolvedValue({
    status: "prepared",
    prepared: prepared(params, 2),
  });
  await using screen = await render(view(false));
  await click(screen.getByRole("radio", { name: "Option A", exact: true }));
  await click(button(screen, "Adopt Option A"));
  const merge = button(screen, "Merge into the current code");
  await expect.element(merge).toBeEnabled();
  await screen.rerender(view(true));
  await expect.element(merge).toBeDisabled();
  await screen.rerender(view(false));
  await expect.element(merge).toBeEnabled();
});

it("YX-07 a stopped adoption goes on only while the conversation rests, and can be cancelled", async () => {
  const { context, view } = adoptionPage({
    ...retrySession,
    winnerId: candidate.candidateId,
    adoption: { state: "resumable", offers: ["cancel", "resume"], cleanup: null },
  });
  const params = { kind: "resume", sessionId: retrySession.sessionId } as const;
  context.targetActions.prepareAdoption.mockResolvedValue({
    status: "prepared",
    prepared: prepared(params, 2),
  });
  await using screen = await render(view(true));
  await expect.element(button(screen, "Continue")).toBeDisabled();
  await expect.element(button(screen, "Cancel")).toBeEnabled();
  await screen.rerender(view(false));
  await click(button(screen, "Continue"));
  await expect.element(button(screen, "Confirm")).toBeEnabled();
  await screen.rerender(view(true));
  await expect.element(button(screen, "Confirm")).toBeDisabled();
});

it("YX-06 a preview belongs to the selected result, and a late one does not come back", async () => {
  const { context, view } = adoptionPage(retrySession);
  const params = { kind: "adopt", sessionId: retrySession.sessionId } as const;
  const { prepareAdoption } = context.targetActions;
  const first = Promise.withResolvers<AdoptionLook>();
  prepareAdoption.mockReturnValueOnce(first.promise);
  await using screen = await render(view(false));
  const optionA = screen.getByRole("radio", { name: "Option A", exact: true });
  await click(optionA);
  await click(button(screen, "Adopt Option A"));
  await expect.element(optionA).toBeDisabled();
  first.resolve({ status: "prepared", prepared: prepared(params, 2) });
  await expect.element(screen.getByText(/Merges 2 files/)).toBeVisible();

  for (const late of [
    { status: "prepared", prepared: prepared(params, 3) },
    { status: "refused", reason: null },
  ] as const) {
    const second = Promise.withResolvers<AdoptionLook>();
    prepareAdoption.mockReturnValueOnce(second.promise);
    await click(screen.getByRole("switch", { name: "Keep the others" }));
    await click(button(screen, "Back"));
    await expect.element(optionA).toBeDisabled();
    second.resolve(late);
    await expect.element(optionA).toBeEnabled();
    expect(button(screen, "Merge into the current code").query()).toBeNull();
    expect(says(screen, "This isn't possible. Nothing was changed.").query()).toBeNull();
    prepareAdoption.mockResolvedValueOnce({ status: "prepared", prepared: prepared(params, 2) });
    await click(button(screen, "Adopt Option A"));
    await expect.element(screen.getByText(/Merges 2 files/)).toBeVisible();
  }
});
