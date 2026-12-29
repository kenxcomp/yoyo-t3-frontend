import type {
  AuditCategory,
  AuditRule,
  AuditUsageRow,
  BridgeAudit,
} from "@t3tools/yoyo-link/audit";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import {
  audit,
  auditSession,
  category,
  decision,
  detail,
  instanceId,
  pageContext,
  reviewRead,
  reviewTarget,
  threadId,
} from "../testkit/businessPages";
import { parseYoyoSearch } from "../modulePlaceSearch";
import { wantedTargets } from "../target/target";
import type { ReviewWrite, WriteOutcome } from "../writes/write";
import { ReviewModule } from "./ReviewModule";

const click = (locator: { element: () => Element }) => userEvent.click(locator.element());

const base = {
  module: "review",
  instanceId,
  target: reviewTarget,
  threadId,
  threadScope: threadId,
} as const;
const button = (screen: Awaited<ReturnType<typeof render>>, name: string | RegExp) =>
  screen.getByRole("button", { name, exact: typeof name === "string" });
const switchRole = "Don't ask again";
const categoryRead = (row: AuditCategory) => ({
  ...audit,
  selected: { ...detail, categories: [row] },
});
const pairs = (row: AuditCategory) => row.decisions.map(({ id, digest }) => ({ id, digest }));

it("YA-01 labels scoped history without exposing project rules, and shows patrol wording from data", async () => {
  const context = pageContext();
  const scoped = { ...auditSession, scoped: true, scopeLabel: "Release cohort" };
  const module = (part: string, data: BridgeAudit) => (
    <ReviewModule {...context.props({ review: reviewRead(data, scoped) }, part)} />
  );
  await using screen = await render(module(`session:${scoped.sessionId}`, audit));
  expect(screen.getByText(scoped.scopeLabel, { exact: true }).element()).toBeVisible();
  expect(screen.getByRole("switch", { name: switchRole }).query()).toBeNull();
  expect(button(screen, /No longer asked/).query()).toBeNull();
  const patrol = {
    ...audit,
    selected: { ...detail, schedule: { intervalMs: 3_600_000, scheduledTaskId: "bound" } },
  };
  await screen.rerender(
    <ReviewModule {...context.props({ review: reviewRead(patrol) }, "patrol")} />,
  );
  expect(screen.getByText("Checked every hour.", { exact: true }).element()).toBeVisible();
  await screen.rerender(
    <ReviewModule
      {...context.props(
        { review: reviewRead(patrol, { ...auditSession, status: "disabled" }) },
        "patrol",
      )}
    />,
  );
  expect(screen.getByText("It has stopped.", { exact: true }).element()).toBeVisible();
});

it("YA-02 confirms the whole rendered category and leaves a racing decision unseen", async () => {
  const context = pageContext();
  const decisions = Array.from({ length: 21 }, (_, index) => ({
    ...decision,
    id: `id-${index}`,
    digest: `digest-${index}`,
    summary: `Review choice ${index}`,
  }));
  const oldCategory = { ...category, decisions };
  const nextCategory = {
    ...oldCategory,
    revision: "new-category-revision",
    decisions: [
      ...decisions,
      {
        ...decision,
        id: "racing",
        digest: "racing-digest",
        summary: "A decision made during confirmation",
      },
    ],
  };
  const view = (row: AuditCategory) => (
    <ReviewModule {...context.props({ review: reviewRead(categoryRead(row)) })} />
  );
  const outcome = Promise.withResolvers<WriteOutcome>();
  context.targetActions.write.mockReturnValueOnce(outcome.promise);
  await using screen = await render(view(oldCategory));
  for (const row of decisions)
    expect(screen.getByText(row.summary, { exact: true }).element()).toBeVisible();
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await click(button(screen, "Seen"));
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        expected: oldCategory.revision,
        change: {
          action: "confirm",
          session: detail.session,
          params: { category: oldCategory.category, decisions: pairs(oldCategory) },
        },
      } satisfies ReviewWrite,
    ],
  ]);
  await screen.rerender(view(nextCategory));
  await act(() => outcome.resolve({ status: "changed" }));
  expect(screen.getByRole("status").element()).toHaveTextContent(
    "Something changed just now. Nothing was saved. Look over it and try again.",
  );
  expect(
    screen.getByText("A decision made during confirmation", { exact: true }).element(),
  ).toBeVisible();
  expect(screen.getByRole("img", { name: "0 of 22 decisions seen" }).element()).toBeVisible();
  expect(context.targetActions.write).toHaveBeenCalledOnce();
});

it("YA-03 eligible unscoped rule changes write individually and only a new read changes the switch", async () => {
  const context = pageContext();
  context.targetActions.write.mockResolvedValue({ status: "done", result: null });
  const project = { ruleId: "project-rule", scope: "project" } as const;
  const global = { ruleId: "global-rule", scope: "global" } as const;
  const view = (row: AuditCategory, digest = "rules-1") => (
    <ReviewModule
      {...context.props({
        review: reviewRead({ ...categoryRead(row), rules: { ...audit.rules, digest } }),
      })}
    />
  );
  await using screen = await render(view({ ...category, eligible: false }));
  expect(
    screen.getByText("You are always asked first about this category").element(),
  ).toBeVisible();
  expect(screen.getByRole("switch", { name: switchRole }).query()).toBeNull();
  expect(context.targetActions.write).not.toHaveBeenCalled();
  await screen.rerender(view(category));
  const toggle = screen.getByRole("switch", { name: switchRole });
  await click(toggle);
  expect(toggle.element()).toHaveAttribute("aria-checked", "false");
  await screen.rerender(view({ ...category, rule: project }, "rules-2"));
  expect(toggle.element()).toHaveAttribute("aria-checked", "true");
  await click(screen.getByRole("radio", { name: "All projects" }));
  await screen.rerender(view({ ...category, rule: project }, "rules-3"));
  context.targetActions.write.mockResolvedValueOnce({
    status: "done",
    result: { effective: { scope: "global" } },
  });
  await click(toggle);
  await screen.rerender(view({ ...category, rule: global }, "rules-4"));
  expect(screen.getByRole("status").element()).toHaveTextContent(
    "The rule for all projects still applies.",
  );
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        expected: "rules-1",
        change: {
          action: "rule.create",
          session: detail.session,
          params: { category: category.category, scope: "project", decisions: pairs(category) },
        },
      },
    ],
    [
      {
        ...base,
        expected: "rules-2",
        change: {
          action: "rule.move",
          params: { category: category.category, from: "project", to: "global" },
        },
      },
    ],
    [
      {
        ...base,
        expected: "rules-3",
        change: {
          action: "rule.revoke",
          params: { category: category.category, scope: "project" },
        },
      },
    ],
  ]);
});

it("YA-04 keeps project and covered global usage separate and scopes rule actions", async () => {
  const context = pageContext();
  const rules: AuditRule[] = [
    {
      category: category.category,
      label: category.label,
      ruleId: "project-rule",
      scope: "project",
      hidden: false,
    },
    {
      category: category.category,
      label: category.label,
      ruleId: "global-rule",
      scope: "global",
      hidden: true,
    },
  ];
  const usage = (ruleId: string, index: number): AuditUsageRow => ({
    at: decision.decidedAt,
    auditId: `use-${index}`,
    ruleId,
    category: category.category,
    summary: `Used for ${ruleId} number ${index}`,
    recommendedChoice: "CSV",
  });
  const items = Array.from({ length: 10 }, (_, index) =>
    usage(index % 2 === 0 ? "project-rule" : "global-rule", index),
  );
  const firstPage = { ...audit.usage, total: 12, items };
  context.targetActions.loadUses.mockResolvedValue({
    ...firstPage,
    offset: 10,
    items: [usage("project-rule", 10), usage("global-rule", 11)],
  });
  const data = {
    ...audit,
    rules: { status: "ok", digest: "rules-1", items: rules },
    usage: firstPage,
  } as const;
  await using screen = await render(
    <ReviewModule {...context.props({ review: reviewRead(data) }, "rules")} />,
  );
  await click(screen.getByText("This project only", { exact: true }).first());
  await click(screen.getByText("Covered by the rule of this project", { exact: true }));
  const project = screen
    .getByText(items[0]!.summary, { exact: true })
    .element()
    .closest("details")!;
  const global = screen.getByText(items[1]!.summary, { exact: true }).element().closest("details")!;
  expect(project.compareDocumentPosition(global) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(project.textContent).toContain("Used lately:");
  await click(button(screen, "More").first());
  expect(context.targetActions.loadUses.mock.calls).toEqual([[reviewTarget, 10]]);
  expect(project.textContent).toContain("Used 6 times. The latest:");
  expect(project.textContent).toContain(usage("project-rule", 10).summary);
  expect(global.textContent).toContain(usage("global-rule", 11).summary);
  expect(project.textContent).not.toContain(usage("global-rule", 11).summary);
  expect(context.targetActions.write).not.toHaveBeenCalled();
  context.targetActions.write.mockResolvedValueOnce({
    status: "refused",
    reason: "Already set for all projects",
  });
  await click(screen.getByRole("radio", { name: "All projects", exact: true }).first());
  await click(button(screen, "Ask again").first());
  expect(context.targetActions.write.mock.calls).toEqual([
    [
      {
        ...base,
        expected: "rules-1",
        change: {
          action: "rule.move",
          params: { category: category.category, from: "project", to: "global" },
        },
      },
    ],
    [
      {
        ...base,
        expected: "rules-1",
        change: {
          action: "rule.revoke",
          params: { category: category.category, scope: "project" },
        },
      },
    ],
  ]);
});

it("YA-04 copies the complete recorded correction prompt without a write", async () => {
  const context = pageContext();
  await using screen = await render(<ReviewModule {...context.props({ review: reviewRead() })} />);
  using clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await click(screen.getByText(decision.summary, { exact: true }));
  await click(button(screen, "I disagree, copy a correction prompt").first());
  expect(clipboard.mock.calls).toEqual([[decision.correctionPrompt]]);
  expect(context.targetActions.write).not.toHaveBeenCalled();
});

it("YA-01 what belongs to an earlier session is opened for that session", async () => {
  const context = pageContext();
  const { sessionId } = auditSession;
  const patrol = { ...audit, patrols: [{ ...audit.patrols[0]!, sessionId }] };
  const review = { ...reviewRead(patrol), target: { ...reviewTarget, sessionId } };
  const view = (part: string) => <ReviewModule {...context.props({ review }, part)} />;
  await using screen = await render(view(`session:${sessionId}`));
  await click(button(screen, /Night patrol/));
  const part = `patrol:${sessionId}`;
  expect(context.actions.go).toHaveBeenLastCalledWith("review", { thread: threadId, part });
  expect(parseYoyoSearch({ view: "review", thread: threadId, part })).toMatchObject({ part });
  const place = context.props({}).shown!;
  expect(wantedTargets({ module: "review", place, part })).toEqual([
    { ...reviewTarget, sessionId },
  ]);
  await screen.rerender(view(part));
  expect(screen.getByRole("heading", { level: 1 }).element()).toHaveTextContent("Checked once");
  await click(button(screen, "Review"));
  expect(context.actions.go).toHaveBeenLastCalledWith("review", {
    thread: threadId,
    part: `session:${sessionId}`,
  });
});
