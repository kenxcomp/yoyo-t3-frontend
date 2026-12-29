import { expect, it } from "vite-plus/test";

import type { FactsState } from "../connection/model";
import {
  candidate,
  choice,
  emptyRetry,
  recordedModels,
  retryRead,
  retrySession,
  route,
  run,
  snapshot,
} from "../testkit/businessPages";
import {
  comboNameState,
  firstStart,
  momentOf,
  promptOf,
  requestOf,
  retryView,
  roundWindow,
  suggestedModels,
  useableCombo,
} from "./retryView";

function show(
  data = emptyRetry,
  part: string | null = null,
  local = new Map<string, { text: string; hasAttachments: boolean }>(),
  facts: FactsState = "published",
) {
  return retryView({ retry: retryRead(data), facts, part, local });
}

it("YX-01 uses completed runs in ordinal order, windows them and distinguishes saved code", () => {
  const runs = Array.from({ length: 25 }, (_, index) => run(index + 1)).reverse();
  const saved = snapshot("run-2");
  const view = show(
    {
      ...emptyRetry,
      runs: [{ ...run(26), status: "running" }, ...runs],
      snapshots: [saved, { ...snapshot("run-9"), label: "Auto (agent)", createdAt: 3 }],
    },
    null,
    new Map([
      [
        "run-25",
        {
          text: "\n\nUse [the export](https://sample.invalid/export)\nMore instructions",
          hasAttachments: false,
        },
      ],
    ]),
  );
  expect(view.rounds.map((row) => row.ordinal)).toEqual(
    Array.from({ length: 25 }, (_, index) => index + 1),
  );
  expect(view.rounds.at(-1)?.title).toBe("Use the export");
  expect(view.moments.map((row) => row.snapshot.snapshotId)).toEqual([saved.snapshotId]);
  expect(roundWindow(view.rounds, null)).toMatchObject({
    shown: Array.from({ length: 12 }, (_, index) => ({ ordinal: index + 14 })),
    earlier: "run-13",
    later: null,
  });
  expect(roundWindow(view.rounds, "run-13")).toMatchObject({ earlier: "run-12", later: "run-25" });
  expect(momentOf(view, null)).toMatchObject({
    start: { runId: "run-25" },
    code: "stays",
    canSave: true,
  });
  expect(momentOf(view, { runId: "run-2" })).toMatchObject({ code: "stays", canSave: false });
  expect(momentOf(view, { snapshotId: saved.snapshotId })).toMatchObject({
    start: { snapshotId: saved.snapshotId },
    code: "restores",
    canSave: false,
    round: { runId: "run-2" },
  });
  expect(
    momentOf(show({ ...emptyRetry, runs, snapshots: [snapshot("run-25")] }), null),
  ).toMatchObject({ start: { runId: "run-25" }, code: "stays", canSave: false });
});

it.each([
  ["prepared", [{ ...candidate, status: "pending" }], null, null],
  ["running", [candidate, { ...candidate, status: "running" }], null, null],
  ["results", [candidate], null, null],
  ["adoption", [candidate], "resumable", null],
  ["adoption", [candidate], "uncertain", null],
  ["adoption", [candidate], "unknown", null],
  ["ended", [candidate], "adopted", "merged"],
  ["ended", [candidate], "ended_otherwise", "cancelled"],
] as const)("YX-02 explicit session shows %s", (page, candidates, state, outcome) => {
  const session = {
    ...retrySession,
    candidates,
    outcome,
    adoption: state ? { state, offers: [], cleanup: null } : null,
  };
  expect(
    show({ ...emptyRetry, sessions: [session] }, `session:${session.sessionId}`),
  ).toMatchObject({ page, session });
});

it("YX-02 prioritizes unfinished adoption, then the newest open session, while new and pick override it", () => {
  const older = {
    ...retrySession,
    sessionId: "older",
    createdAt: 1,
    adoption: { state: "resumable" as const, offers: ["resume"], cleanup: null },
  };
  const newer = { ...retrySession, createdAt: 2 };
  const data = { ...emptyRetry, runs: [run(1)], sessions: [newer, older] };
  expect(show(data)).toMatchObject({ page: "adoption", session: older, open: [newer] });
  expect(
    show({
      ...data,
      sessions: [older, { ...newer, createdAt: 3 }].map((row) => ({ ...row, adoption: null })),
    }).session?.sessionId,
  ).toBe(newer.sessionId);
  expect(show(data, "new").page).toBe("moment");
  expect(show(data, "pick").page).toBe("pick");
  expect(show(emptyRetry, "pick").page).toBe("empty");
  expect(
    retryView({
      retry: { ...retryRead(), status: "damaged" },
      facts: "published",
      part: null,
      local: new Map(),
    }).page,
  ).toBe("damaged");
  expect(
    retryView({
      retry: { ...retryRead(), status: "error", data: null },
      facts: "published",
      part: null,
      local: new Map(),
    }).page,
  ).toBe("unreadable");
});

it("YX-03 repeats the visible request for the round after a saved moment and joins the extra text", () => {
  const first = snapshot("run-1");
  const local = new Map([
    ["run-1", { text: "Original question", hasAttachments: false }],
    ["run-2", { text: "  Fix the export  ", hasAttachments: true }],
  ]);
  const view = show({ ...emptyRetry, runs: [run(1), run(2)], snapshots: [first] }, "pick", local);
  expect(momentOf(view, { snapshotId: first.snapshotId })).not.toBeNull();
  const saved = momentOf(view, { snapshotId: first.snapshotId })!;
  const request = requestOf(view, saved, local);
  expect(request).toEqual(local.get("run-2"));
  expect(requestOf(view, momentOf(view, { runId: "run-1" })!, local)).toEqual(local.get("run-1"));
  expect(requestOf(view, saved, new Map())).toEqual({ text: "", hasAttachments: false });
  // The page itself has started round 2, so round 3 has the next request of the user.
  const known = new Map([["run-3", { text: "Fix the import", hasAttachments: false }]]);
  const later = show({ ...emptyRetry, runs: [run(1), run(2), run(3)], snapshots: [first] }, "pick");
  expect(requestOf(later, momentOf(later, { snapshotId: first.snapshotId })!, known)).toEqual(
    known.get("run-3"),
  );
  expect(promptOf(request.text, "  Keep headers  ")).toBe("Fix the export\n\nKeep headers");
  expect(promptOf(request.text, " ")).toBe("Fix the export");
});

it("YX-03 suggests eight distinct usable models and validates combination names and their routes", () => {
  const catalog = [
    "prior",
    "combo",
    "round-model",
    ...Array.from({ length: 9 }, (_, index) => `model-${index}`),
  ].map((model) => choice(model));
  const temporary = { ...choice("temporary"), access: "temporary" as const };
  const unavailable = { ...choice("unavailable"), access: "unauthorized" as const };
  const combos = Array.from({ length: 20 }, (_, index) => ({
    name: `Combo ${index}`,
    routes: [
      route("prior", "high"),
      route("combo", "gone"),
      route("temporary"),
      route("unavailable"),
      ...catalog.slice(3).map((model) => route(model.model)),
    ],
  }));
  const prior = {
    ...retrySession,
    blind: false,
    candidates: [{ ...candidate, ...route("prior") }],
  };
  const view = show({ ...emptyRetry, runs: [run(1)], sessions: [prior] }, "pick");
  expect(useableCombo(combos[0]!, [temporary, unavailable, ...catalog])).toMatchObject({
    picked: [
      { ...route("prior", "high"), label: "prior" },
      { ...route("combo"), label: "combo" },
      ...catalog.slice(3).map((model) => ({ ...route(model.model), label: model.label })),
    ],
    missing: ["temporary", "unavailable"],
  });
  expect(
    suggestedModels({
      view,
      moment: momentOf(view, null)!,
      combos,
      models: { ...recordedModels, catalog: [temporary, unavailable, ...catalog] },
    }).map((model) => model.model),
  ).toEqual(["prior", "combo", "model-0", "model-1", "model-2", "model-3", "model-4", "model-5"]);
  expect(
    [" ", "x".repeat(41), " Combo 0 ", "New"].map((name) => comboNameState(name, combos)),
  ).toEqual(["empty", "too_long", "replaces", "full"]);
});

const saved = snapshot("run-1");
const explicit = { snapshotId: saved.snapshotId };

// Every row has a saved moment of round 1. The last column is what the page starts with by itself.
it.each([
  ["ok", "published", null, "moment", "known", { runId: "run-2" }],
  ["ok", "unavailable", "pick", "pick", "known", { runId: "run-2" }],
  ["missing", "nothing", null, "moment", "known", explicit],
  ["missing", "pending", null, "moment", "waiting", null],
  ["missing", "pending", "pick", "pick", "waiting", null],
  ["missing", "published", null, "moment", "waiting", null],
  ["expired", "runs_only", "pick", "pick", "waiting", null],
  ["missing", "catalog_only", null, "moment", "unread", null],
  ["expired", "unavailable", "pick", "pick", "unread", null],
] as const)(
  "YX-02 rounds that are %s with facts %s for the part %s give %s, %s",
  (runs, facts, part, page, roundsState, start) => {
    const data = {
      ...emptyRetry,
      facts: { catalog: "ok", runs } as const,
      runs: runs === "ok" ? [run(1), run(2)] : [],
      snapshots: [saved],
    };
    const view = show(data, part, new Map(), facts);
    expect(view).toMatchObject({ page, roundsState });
    expect(firstStart(view)).toEqual(start);
    // An explicit choice of the saved moment works in every state, and one of a round does not.
    expect(momentOf(view, explicit)).toMatchObject({ code: "restores" });
    expect(momentOf(view, { runId: "run-2" }) === null).toBe(runs !== "ok");
    const without = show({ ...data, runs: [], snapshots: [] }, part, new Map(), facts);
    const isEmpty = part === null || roundsState === "known";
    expect(without).toMatchObject({ page: isEmpty ? "empty" : "pick", roundsState });
    expect(firstStart(without)).toBeNull();
  },
);
