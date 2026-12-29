import * as Effect from "effect/Effect";
import type { AttemptRow, AttemptStore } from "../../delivery/attempts";
import { AttemptStoreFailed } from "../../delivery/attempts";
import type { MessageLookup, ThreadGate, YoyoThreads } from "../../delivery/threads";

import { PlanRowsFailed, type PlanRows, type PlanRow } from "../../retry/planRows";

export const environment = "fixture-environment";
/** The newest run of an open gate comes from `lastRun`. */
type FixtureGate =
  | Extract<ThreadGate, { readonly open: false }>
  | Omit<Extract<ThreadGate, { readonly open: true }>, "lastRun">;
type Send = Parameters<YoyoThreads["Service"]["send"]>[0];

export const fakeThreads = () => {
  const sends: Send[] = [];
  const gates: string[] = [];
  const lookups: Array<{ threadId: string; messageId: string }> = [];
  const behavior = {
    gate: (_threadId: string): FixtureGate => ({ open: true, working: false }),
    /** Every round that begins gives another one. */
    lastRun: "last-run",
    send: (_message: Send): ReturnType<YoyoThreads["Service"]["send"]> => Effect.void,
    find: (_threadId: string, _messageId: string): MessageLookup => ({ status: "missing" }),
  };
  const threads: YoyoThreads["Service"] = {
    environmentId: Effect.succeed(environment),
    gate: (threadId) =>
      Effect.sync(() => {
        gates.push(threadId);
        const gate = behavior.gate(threadId);
        return gate.open ? { ...gate, lastRun: behavior.lastRun } : gate;
      }),
    send: (message) =>
      Effect.suspend(() => {
        sends.push(message);
        return behavior.send(message);
      }),
    find: (threadId, messageId) =>
      Effect.sync(() => {
        lookups.push({ threadId, messageId });
        return behavior.find(threadId, messageId);
      }),
  };
  return { threads, sends, gates, lookups, behavior };
};

export const memoryAttempts = () => {
  const rows = new Map<string, AttemptRow>();
  const faults = { read: false, write: false };
  const failed = () => Effect.fail(new AttemptStoreFailed({}));
  const attempts: AttemptStore["Service"] = {
    all: Effect.suspend(() => (faults.read ? failed() : Effect.succeed(new Map(rows)))),
    update: (key, change) =>
      Effect.suspend(() => {
        if (faults.read) return failed();
        const current = rows.get(key) ?? null;
        const next = change(current);
        if (next === null) return Effect.succeed(current);
        if (faults.write) return failed();
        rows.set(key, structuredClone(next));
        return Effect.succeed(next);
      }),
    remove: (key) =>
      Effect.suspend(() =>
        faults.write
          ? failed()
          : Effect.sync(() => {
              rows.delete(key);
            }),
      ),
  };
  return { attempts, rows, faults };
};

export const memoryPlans = () => {
  const rows = new Map<string, PlanRow>();
  /** `broken` has the keys whose rows can't be read or written. */
  const faults = { read: false, write: false, broken: new Set<string>() };
  const planRows: PlanRows["Service"] = {
    all: Effect.suspend(() =>
      faults.read
        ? Effect.fail(new PlanRowsFailed({}))
        : Effect.succeed(new Map([...rows].filter(([key]) => !faults.broken.has(key)))),
    ),
    update: (key, change) =>
      Effect.suspend(() => {
        if (faults.read || faults.write || faults.broken.has(key)) {
          return Effect.fail(new PlanRowsFailed({}));
        }
        const next = change(rows.get(key) ?? null);
        if (next === null) rows.delete(key);
        else rows.set(key, structuredClone(next));
        return Effect.succeed(next);
      }),
  };
  return { rows, faults, planRows };
};
