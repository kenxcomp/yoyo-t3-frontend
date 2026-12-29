import type { BridgeModels } from "@t3tools/yoyo-link/models";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import replies from "../../../../../packages/yoyo-link/src/modules.replies.json";
import { render } from "../../../test/render";
import {
  choice,
  instanceId,
  modelsRead,
  modelsTarget,
  pageContext,
  recordedModels,
  route,
  threadId,
} from "../testkit/businessPages";
import { ModelsModule } from "./ModelsModule";

const click = (locator: { element: () => Element }) => userEvent.click(locator.element());

const modelA = route("alpha");
const modelB = route("beta");
const data: BridgeModels = {
  ...recordedModels,
  catalogStatus: "ok",
  catalog: [choice("alpha", "Alpha"), choice("beta", "Beta")],
  layers: { global: {}, project: { BLUE: modelA }, thread: {}, task: {} },
  effective: Object.fromEntries(
    Object.keys(recordedModels.effective).map((role) => [
      role,
      {
        value:
          role === "DESIGNERS"
            ? [modelA, modelB, modelA]
            : role.endsWith("COUNCIL")
              ? [modelA]
              : modelA,
        origin: role === "BLUE" ? "project" : "default",
        managed: false,
        available: true,
      },
    ]),
  ),
  presets: { "Export preset": { BLUE: modelB } },
  policy: {
    ...recordedModels.policy,
    status: "ok",
    revision: "policy-revision",
    effective: { uiDesign: "dual-model" },
    layers: { global: {}, project: {}, thread: {}, task: {} },
  },
};

const base = {
  module: "models",
  instanceId,
  target: modelsTarget,
  threadScope: null,
  conversation: threadId,
  task: null,
} as const;
const design = { mode: "external-handoff", prompt: "Follow the export brief" } as const;
const button = (name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

async function changeDesign() {
  await openStage("Interface design");
  await click(page.getByRole("radio", { name: "Use an external tool", exact: true }));
  await userEvent.fill(
    page.getByRole("textbox", { name: "Additional request" }).element(),
    design.prompt,
  );
}

async function openStage(name: string) {
  const stage = page.getByText(name, { exact: true });
  if (!stage.element().closest("details")?.open) await click(stage);
}

async function setBeta() {
  await openStage("Build and test");
  await click(button(/^Writes the code: Alpha,/));
  await click(page.getByRole("radio", { name: "Beta", exact: true }));
  await userEvent.keyboard("{Escape}");
}

it("YM-03 expired facts preserve readable values and design edits and permit preset deletion", async () => {
  const context = pageContext();
  const expired = { ...data, catalogStatus: "expired" as const, catalog: [] };
  await using screen = await render(
    <ModelsModule {...context.props({ models: modelsRead(expired) }, "project")} />,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Who does which step" }).element(),
  ).toBeVisible();
  expect(screen.getByText("T3 Code has no models that can be used now.").element()).toBeVisible();
  await openStage("Build and test");
  const blue = button(/^Writes the code: /);
  expect(blue.element()).toBeVisible();
  expect(blue.element()).toHaveAccessibleName(/alpha/i);
  expect(page.getByRole("radio", { name: "Beta", exact: true }).query()).toBeNull();
  await click(button("Apply a preset"));
  const name = page.getByRole("textbox", { name: "Name of the preset" });
  if (name.query()) await userEvent.fill(name.element(), "New preset");
  const presetSave = page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .query();
  if (presetSave) expect(presetSave).toBeDisabled();
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await click(button("Delete preset Export preset"));
  await click(button("Delete"));
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        expected: "models-revision",
        change: { action: "preset.delete", params: { name: "Export preset" } },
      },
    ],
  ]);
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await changeDesign();
  await click(button("Save"));
  expect(context.targetActions.write.mock.calls.slice(1)).toEqual([
    [
      {
        ...base,
        expected: "policy-revision",
        change: { action: "uiDesign.save", params: { scope: "project", ...design } },
      },
    ],
  ]);
});

it.each([
  [
    "models",
    replies["models-save-partly-models"].data.operation.result,
    "The models were saved, the design method was not.",
  ],
  [
    "design",
    replies["models-save-partly-design"].data.operation.result,
    "The design method was saved, the models were not.",
  ],
] as const)(
  "YM-04 keeps the conflicted project draft and reports a save of %s alone",
  async (saved, result, message) => {
    const context = pageContext();
    context.targetActions.write
      .mockResolvedValueOnce({ status: "changed" })
      .mockResolvedValueOnce({ status: "done", result });
    const view = (revision: string, modelData = data) => (
      <ModelsModule {...context.props({ models: modelsRead(modelData, revision) }, "project")} />
    );
    await using screen = await render(view("first-revision"));
    await setBeta();
    await click(button("Undo"));
    expect(button(/^Writes the code: Alpha,/).element()).toBeVisible();
    expect(context.targetActions.write).not.toHaveBeenCalled();
    await click(button(/^Writes the code: Alpha,/));
    await click(page.getByRole("radio", { name: "Beta", exact: true }));
    await userEvent.keyboard("{Escape}");
    await changeDesign();
    const request = (expected: string) => ({
      ...base,
      expected,
      change: {
        action: "save",
        params: {
          scope: "project",
          roles: { BLUE: modelB },
          uiDesign: { ...design, expected: "policy-revision" },
        },
      },
    });
    expect(context.targetActions.write).not.toHaveBeenCalled();
    await click(button("Save"));
    expect(context.targetActions.write.mock.calls).toEqual([[request("first-revision")]]);
    await screen.rerender(view("second-revision"));
    expect(screen.getByRole("status").element()).toHaveTextContent(
      "Something changed just now. Nothing was saved. Look over it and try again.",
    );
    expect(page.getByRole("textbox", { name: "Additional request" }).element()).toHaveValue(
      design.prompt,
    );
    await openStage("Build and test");
    expect(button(/^Writes the code: Beta,/).element()).toBeVisible();
    await click(button("Save"));
    expect(context.targetActions.write.mock.calls).toEqual([
      [request("first-revision")],
      [request("second-revision")],
    ]);
    const updated: BridgeModels =
      saved === "models"
        ? {
            ...data,
            layers: { ...data.layers, project: { BLUE: modelB } },
            effective: {
              ...data.effective,
              BLUE: { origin: "project", value: modelB, available: true, managed: false },
            },
          }
        : {
            ...data,
            policy: {
              ...data.policy,
              revision: "new-policy",
              effective: { uiDesign: design.mode, uiDesignPrompt: design.prompt },
              layers: {
                ...data.policy.layers,
                project: { uiDesign: design.mode, uiDesignPrompt: design.prompt },
              },
            },
          };
    await screen.rerender(view("third-revision", updated));
    // The reason of the refused part stands beside the sentence.
    const status = screen.getByRole("status");
    expect(status.getByText(message, { exact: true }).element()).toBeVisible();
    expect(status.getByText("Why", { exact: true }).element()).toBeVisible();
    expect(screen.getByText("Saved to “Project”", { exact: true }).query()).toBeNull();
    expect(
      screen.getByText("1 change, used from the next batch of tasks", { exact: true }).element(),
    ).toBeVisible();
  },
);

it("YM-04 applies and undoes a preset locally, then saves and deletes a preset", async () => {
  const context = pageContext();
  const valid = {
    ...data,
    catalog: [...data.catalog, choice("gamma", "Gamma")],
    effective: {
      ...data.effective,
      DESIGNERS: { ...data.effective.DESIGNERS!, value: [modelA, modelB, route("gamma")] },
      UI_B: { ...data.effective.UI_B!, value: modelB },
    },
  };
  context.targetActions.write.mockResolvedValue({ status: "done", result: null });
  await using screen = await render(
    <ModelsModule {...context.props({ models: modelsRead(valid) }, "project")} />,
  );
  await click(button("Apply a preset"));
  await click(button(/^Export preset/));
  expect(
    screen.getByText("1 change, used from the next batch of tasks", { exact: true }).element(),
  ).toBeVisible();
  await click(button("Undo"));
  expect(
    screen.getByText("1 change, used from the next batch of tasks", { exact: true }).query(),
  ).toBeNull();
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await click(button("Apply a preset"));
  await userEvent.fill(
    page.getByRole("textbox", { name: "Name of the preset" }).element(),
    "Saved export",
  );
  const dialog = page.getByRole("dialog", { name: "Apply to “Project”" });
  await click(dialog.getByRole("button", { name: "Save", exact: true }));
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        expected: "models-revision",
        change: {
          action: "preset.save",
          params: {
            name: "Saved export",
            roles: Object.fromEntries(
              Object.entries(valid.effective).map(([role, value]) => [role, value.value]),
            ),
          },
        },
      },
    ],
  ]);
  const updated = { ...valid, presets: { ...valid.presets, "Saved export": { BLUE: modelA } } };
  await screen.rerender(
    <ModelsModule
      {...context.props({ models: modelsRead(updated, "preset-revision") }, "project")}
    />,
  );
  if (!dialog.query()) await click(button("Apply a preset"));
  await click(button("Delete preset Saved export"));
  expect(context.targetActions.write).toHaveBeenCalledOnce();
  await click(button("Delete"));
  expect(context.targetActions.write.mock.calls.slice(1)).toEqual([
    [
      {
        ...base,
        expected: "preset-revision",
        change: { action: "preset.delete", params: { name: "Saved export" } },
      },
    ],
  ]);
});

it("YM-02 designers cannot select the other designer's model", async () => {
  const context = pageContext();
  const modelData = {
    ...data,
    effective: { ...data.effective, UI_B: { ...data.effective.UI_B!, value: modelB } },
  };
  await using screen = await render(
    <ModelsModule {...context.props({ models: modelsRead(modelData) }, "project")} />,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Who does which step" }).element(),
  ).toBeVisible();
  await openStage("Interface design");
  await click(button(/^Designer A: Alpha,/));
  const option = page
    .getByRole("dialog", { name: "Designer A" })
    .getByRole("radio", { name: /Beta/ });
  expect(option.element()).toBeVisible();
  expect(option.element().matches(":disabled,[aria-disabled=true]")).toBe(true);
  expect(page.getByText("Used by the other designer", { exact: true }).element()).toBeVisible();
  expect(context.targetActions.write).not.toHaveBeenCalled();
});

it("YM-03 a project without a conversation can change its design method and delete a preset", async () => {
  const context = pageContext();
  const unknown = { ...data, catalogStatus: "missing" as const, catalog: [] };
  const alone = { ...context.props({}).shown!, conversation: null };
  await using _ = await render(
    <ModelsModule
      {...context.props({ models: modelsRead(unknown) }, "project", { shown: alone })}
    />,
  );
  await changeDesign();
  await click(button("Save"));
  await click(button("Apply a preset"));
  await click(button("Delete preset Export preset"));
  await click(button("Delete"));
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        conversation: null,
        expected: "policy-revision",
        change: { action: "uiDesign.save", params: { scope: "project", ...design } },
      },
    ],
    [
      {
        ...base,
        conversation: null,
        expected: "models-revision",
        change: { action: "preset.delete", params: { name: "Export preset" } },
      },
    ],
  ]);
});

it("YM-04 a design draft names a change from elsewhere before it is saved over it", async () => {
  const context = pageContext();
  const unknown = { ...data, catalogStatus: "expired" as const, catalog: [] };
  const elsewhere: BridgeModels = {
    ...unknown,
    policy: {
      ...unknown.policy,
      revision: "policy-from-elsewhere",
      layers: {
        ...unknown.policy.layers,
        project: { uiDesign: "external-handoff", uiDesignPrompt: "Another brief" },
      },
    },
  };
  const view = (now: BridgeModels) => (
    <ModelsModule {...context.props({ models: modelsRead(now) }, "project")} />
  );
  await using screen = await render(view(unknown));
  await changeDesign();
  const note = screen.getByText(
    "Changed elsewhere just now: Design method (Use an external tool, “Another brief”)",
    { exact: true },
  );
  expect(note.query()).toBeNull();
  await screen.rerender(view(elsewhere));
  await expect.element(note).toBeVisible();
  expect(page.getByRole("textbox", { name: "Additional request" }).element()).toHaveValue(
    design.prompt,
  );
  // The click may have come before the note, so the first one saves nothing.
  await click(button("Save"));
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await expect
    .element(screen.getByText(/Something changed just now\. Nothing was saved\./))
    .toBeVisible();
  await click(button("Save"));
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        expected: "policy-from-elsewhere",
        change: { action: "uiDesign.save", params: { scope: "project", ...design } },
      },
    ],
  ]);
});

it("YM-04 a role that changed elsewhere is not saved over by the first click", async () => {
  const context = pageContext();
  const elsewhere: BridgeModels = {
    ...data,
    catalog: [...data.catalog, choice("gamma", "Gamma")],
    layers: { ...data.layers, project: { BLUE: route("gamma") } },
    effective: {
      ...data.effective,
      BLUE: { origin: "project", value: route("gamma"), available: true, managed: false },
    },
  };
  const view = (now: BridgeModels, revision: string) => (
    <ModelsModule {...context.props({ models: modelsRead(now, revision) }, "project")} />
  );
  await using screen = await render(view(data, "first-revision"));
  await setBeta();
  await screen.rerender(view(elsewhere, "second-revision"));
  await expect
    .element(
      screen.getByText("Changed elsewhere just now: Writes the code (Gamma)", { exact: true }),
    )
    .toBeVisible();
  await click(button("Save"));
  // Another change arrives between the two clicks.
  const again = { ...elsewhere, layers: { ...data.layers, project: { BLUE: route("delta") } } };
  await screen.rerender(view(again, "third-revision"));
  await click(button("Save"));
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await click(button("Save"));
  expect(context.targetActions.write).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expected: "third-revision",
      change: { action: "save", params: { scope: "project", roles: { BLUE: modelB } } },
    }),
  );
});

const withBrief = (prompt: string): BridgeModels => ({
  ...data,
  policy: {
    ...data.policy,
    revision: `policy of ${prompt}`,
    layers: {
      ...data.policy.layers,
      project: { uiDesign: "external-handoff", uiDesignPrompt: prompt },
    },
  },
});
const briefSave = (prompt: string) => [
  {
    ...base,
    expected: `policy of ${prompt}`,
    change: { action: "uiDesign.save", params: { scope: "project", ...design } },
  },
];

it("YM-04 a second design change stops the next click, although the models have the same revision", async () => {
  const context = pageContext();
  const view = (now: BridgeModels) => (
    <ModelsModule {...context.props({ models: modelsRead(now) }, "project")} />
  );
  await using screen = await render(view(data));
  await changeDesign();
  await screen.rerender(view(withBrief("Second brief")));
  await click(button("Save"));
  await screen.rerender(view(withBrief("Third brief")));
  await click(button("Save"));
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await expect
    .element(
      screen.getByText(
        "Changed elsewhere just now: Design method (Use an external tool, “Third brief”)",
        { exact: true },
      ),
    )
    .toBeVisible();
  await click(button("Save"));
  expect(context.targetActions.write.mock.calls).toEqual([briefSave("Third brief")]);
});

it.each(["before", "after"] as const)(
  "YM-04 a change that the bridge has found is accepted if its read comes %s the answer, and a later one is not",
  async (order) => {
    const context = pageContext();
    const answer = Promise.withResolvers<{ status: "changed" }>();
    context.targetActions.write
      .mockReturnValueOnce(answer.promise)
      .mockResolvedValueOnce({ status: "changed" });
    const view = (now: BridgeModels) => (
      <ModelsModule {...context.props({ models: modelsRead(now) }, "project")} />
    );
    await using screen = await render(view(data));
    await changeDesign();
    await click(button("Save"));
    expect(context.targetActions.write).toHaveBeenCalledOnce();
    if (order === "before") await screen.rerender(view(withBrief("Second brief")));
    answer.resolve({ status: "changed" });
    await expect
      .element(screen.getByText(/Something changed just now\. Nothing was saved\./))
      .toBeVisible();
    if (order === "after") await screen.rerender(view(withBrief("Second brief")));
    await click(button("Save"));
    expect(context.targetActions.write.mock.calls.slice(1)).toEqual([briefSave("Second brief")]);
    await screen.rerender(view(withBrief("Third brief")));
    await screen.rerender(view(withBrief("Fourth brief")));
    await click(button("Save"));
    expect(context.targetActions.write).toHaveBeenCalledTimes(2);
    await click(button("Save"));
    expect(context.targetActions.write.mock.calls.slice(2)).toEqual([briefSave("Fourth brief")]);
  },
);

it("YM-04 what was typed comes back inside one draft, and not after Undo", async () => {
  const context = pageContext();
  await using _screen = await render(
    <ModelsModule {...context.props({ models: modelsRead(data) }, "project")} />,
  );
  const external = page.getByRole("radio", { name: "Use an external tool", exact: true });
  const typed = page.getByRole("textbox", { name: "Additional request" });
  await changeDesign();
  await click(page.getByRole("radio", { name: "Compare two models", exact: true }));
  await click(external);
  await expect.element(typed).toHaveValue(design.prompt);
  await click(button("Undo"));
  await click(external);
  await expect.element(typed).toHaveValue("");
});
