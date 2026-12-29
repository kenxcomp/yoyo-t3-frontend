import { expect, it } from "vite-plus/test";

import {
  audit,
  auditSession,
  category,
  decision,
  detail,
  reviewRead,
} from "../testkit/businessPages";
import { chosenOption, reviewView, ruleOffer } from "./reviewView";

const now = new Date(2027, 0, 2, 14).getTime();

it("YA-01 tallies all decisions and opens only the requested category after all are seen", () => {
  const categories = detail.categories.map((row, index) => ({ ...row, confirmed: index === 0 }));
  const read = reviewRead({ ...audit, selected: { ...detail, categories } });
  expect(reviewView({ review: read, now, wanted: null })).toMatchObject({
    page: "category",
    count: 4,
    shown: categories[1],
    tally: [
      { category: "product-fork", count: 2, isSeen: true },
      { category: "low-risk-tech-confirm", count: 1, isSeen: false },
      { category: "general-decision", count: 1, isSeen: false },
    ],
  });
  const allSeen = reviewRead({
    ...audit,
    selected: { ...detail, categories: categories.map((row) => ({ ...row, confirmed: true })) },
  });
  expect(reviewView({ review: allSeen, now, wanted: null })).toMatchObject({
    page: "seen",
    shown: null,
    count: 4,
  });
  expect(reviewView({ review: allSeen, now, wanted: category.category }).shown?.category).toBe(
    category.category,
  );
  expect(chosenOption({ ...decision, recommendedChoice: " CSV " })).toEqual({ index: 0 });
  expect(chosenOption({ ...decision, recommendedChoice: "  XML  " })).toEqual({ own: "XML" });
});

it.each([
  [new Date(2027, 0, 1, 18).toISOString(), true],
  [new Date(2027, 0, 1, 17, 59).toISOString(), false],
  [new Date(2027, 0, 2, 11, 59).toISOString(), true],
  [new Date(2027, 0, 2, 12).toISOString(), false],
  ["unreadable", false],
])("YA-01 last night with a second decision at %s is %s", (decidedAt, expected) => {
  const decisions = [
    { ...decision, decidedAt: new Date(2027, 0, 2, 3).toISOString() },
    { ...category.decisions[1]!, decidedAt },
  ];
  const review = reviewRead({
    ...audit,
    selected: { ...detail, categories: [{ ...category, decisions }] },
  });
  expect(reviewView({ review, now, wanted: null })).toMatchObject({
    page: "category",
    isLastNight: expected,
  });
});

it("YA-01 keeps user-only items in bridge order and derives patrol status from the shown session", () => {
  const pending = detail.pendingDecisions[0]!;
  const selected = {
    ...detail,
    pendingDecisions: [pending, { ...pending, id: "ignored", status: "resolved" }],
    refusedWaivers: [
      {
        id: "waiver",
        summary: "Approve screenshots",
        reason: "Mismatch",
        rationale: "Needs a human",
        threadId: "waiver-thread",
        threadLink: "",
        refusedAt: "",
      },
    ],
    schedule: { intervalMs: 3_600_000, scheduledTaskId: "patrol" },
  };
  const view = reviewView({ review: reviewRead({ ...audit, selected }), now, wanted: null });
  expect(view.mine).toMatchObject([
    {
      kind: "decision",
      title: pending.blockingPoint,
      lead: pending.impactAnalysis,
      why: pending.riskReason,
      conversation: pending.threadLink,
    },
    {
      kind: "waiver",
      title: "Approve screenshots",
      lead: "Mismatch",
      why: "Needs a human",
      conversation: "waiver-thread",
    },
  ]);
  expect(view).toMatchObject({ patrolState: "hourly", isCalm: false });
  const calm = audit.patrols.slice(1);
  expect(
    reviewView({
      review: reviewRead(
        { ...audit, selected, patrols: calm },
        { ...auditSession, status: "disabled" },
      ),
      now,
      wanted: null,
    }),
  ).toMatchObject({ patrolState: "stopped", isCalm: true });
});

it("YA-01 damaged receipts and rules preserve the decisions that need attention", () => {
  const review = reviewRead({
    ...audit,
    rules: { status: "damaged", digest: null, items: [] },
    selected: { ...detail, receipts: "damaged", categories: [{ ...category, confirmed: true }] },
  });
  const view = reviewView({ review, now, wanted: null });
  expect(view).toMatchObject({
    page: "category",
    count: 2,
    rulesState: "damaged",
    areReceiptsDamaged: true,
    tally: [{ isSeen: false }],
  });
  expect(ruleOffer(view, category)).toBe("rules_damaged");
});

it.each([false, true])("YA-01 readable empty project with rules present: %s", (withRules) => {
  const items = withRules
    ? [{ ...category, ruleId: "rule", scope: "project" as const, hidden: false }]
    : [];
  const review = reviewRead({
    ...audit,
    selected: null,
    sessions: [],
    rules: { ...audit.rules, items },
  });
  expect(reviewView({ review, now, wanted: null })).toMatchObject({
    page: "empty",
    count: 0,
    rules: items.map((rule) => ({ rule })),
  });
});
