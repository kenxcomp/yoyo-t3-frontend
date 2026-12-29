import { expect, it } from "vite-plus/test";

import { MODULE_START } from "../modulePlace";
import { answerDelivery, hub, hubData, item } from "../testkit/fixtures";
import { hubPage, recommendedOption } from "./hubView";

it.each([
  {
    case: "full text after trimming",
    options: ["Canary", "Full rollout"],
    recommendation: " Full rollout ",
    expected: 2,
  },
  {
    case: "punctuation after a complete option",
    options: ["Canary", "Full rollout"],
    recommendation: "Canary: it limits exposure.",
    expected: 1,
  },
  {
    case: "line break after a complete option",
    options: ["Canary", "Full rollout"],
    recommendation: "Canary\nIt limits exposure.",
    expected: 1,
  },
  {
    case: "longer sentence with no punctuation boundary",
    options: ["Canary", "Full rollout"],
    recommendation: "Canary is safer.",
    expected: null,
  },
  {
    case: "leading number",
    options: ["Canary", "Full rollout"],
    recommendation: "1. Canary",
    expected: null,
  },
  {
    case: "two matching options",
    options: ["Canary", "Canary (small)"],
    recommendation: "Canary (small).",
    expected: null,
  },
  {
    case: "no match",
    options: ["Canary", "Full rollout"],
    recommendation: "Wait until Monday.",
    expected: null,
  },
])("YH-01 recommends by complete option text: $case", ({ options, recommendation, expected }) => {
  expect(recommendedOption({ options, recommendation })).toBe(expected);
});

const first = item();
const second = item({ version: "13:1", label: "#13" });
const third = item({ version: "14:1", label: "#14" });
const recorded = answerDelivery(first, { status: "recorded" });
const waiting = answerDelivery(first, { status: "waiting", passedOn: false });

it.each([
  {
    case: "URL beats kept and active",
    active: first,
    queue: [second, third],
    url: third.version,
    kept: "13",
    expected: third,
    others: [first, second],
  },
  {
    case: "a poll changes active but keeps the question",
    active: second,
    queue: [third, first],
    url: null,
    kept: "12",
    expected: first,
    others: [second, third],
  },
  {
    case: "no URL or kept number uses active",
    active: second,
    queue: [third, first],
    url: null,
    kept: null,
    expected: second,
    others: [third, first],
  },
  {
    case: "an answer waiting for a record stays when kept",
    active: second,
    queue: [first],
    url: null,
    kept: "12",
    deliveries: [waiting],
    expected: first,
    others: [second],
  },
  {
    case: "an answered active item yields to an unanswered one",
    active: first,
    queue: [second],
    url: null,
    kept: null,
    deliveries: [waiting],
    expected: second,
    others: [first],
  },
  {
    case: "a recorded item is no longer kept",
    active: second,
    queue: [first],
    url: null,
    kept: "12",
    deliveries: [recorded],
    expected: second,
    others: [first],
  },
])("YH-02 chooses the item and preserves the queue order: $case", (row) => {
  expect(
    hubPage({
      hub: hub(hubData({ active: row.active, queue: row.queue })),
      place: { ...MODULE_START, item: row.url },
      kept: row.kept,
      deliveries: new Map(row.deliveries?.map((delivery) => [delivery.key, delivery])),
    }),
  ).toEqual({ page: "item", item: row.expected, others: row.others });
});
