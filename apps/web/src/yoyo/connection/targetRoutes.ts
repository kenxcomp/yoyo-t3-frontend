import { type AuditSession, BridgeAudit } from "@t3tools/yoyo-link/audit";
import { type BridgeEnvelope, decodeBridgeData } from "@t3tools/yoyo-link/bridge";
import { BridgeModels } from "@t3tools/yoyo-link/models";
import { BridgeRetry, BridgeRetryFiles } from "@t3tools/yoyo-link/retry";
import * as Effect from "effect/Effect";

import { isReadable } from "../delivery/moduleAccess";
import { pickSession } from "../review/reviewView";
import type { ModelsTarget, RetryTarget, ReviewTarget } from "../target/target";
import type { CandidateFiles, FilesRequest } from "../target/targetContext";
import type { BridgeConnection } from "./bridgeConnection";
import type { ModelsSummary, RetrySummary, ReviewData, ReviewSummary } from "./model";
import { type Pages, readModule } from "./moduleRoutes";
import type { YoyoRequestError } from "./requestError";

const routeOf = (
  path: `/v1/${string}`,
  fields: Readonly<Record<string, string | number | null>>,
): `/v1/${string}` => {
  const query = Object.entries(fields).flatMap(([name, value]) =>
    value === null ? [] : [`${name}=${encodeURIComponent(value)}`],
  );
  return query.length === 0 ? path : `${path}?${query.join("&")}`;
};

/** What a read says beside its data. Without data a refusal is only an error. */
const headOf = (first: BridgeEnvelope | null, data: unknown) => {
  const isRefused = first === null || (data === null && first.error !== undefined);
  return {
    status: isRefused ? ("error" as const) : first.status,
    revision: first?.revision ?? null,
  };
};

const joinAudit = ({ pages }: Pages<BridgeAudit>): BridgeAudit | null => {
  const [head] = pages;
  return head === undefined
    ? null
    : { ...head, sessions: pages.flatMap(({ sessions }) => sessions) };
};

const shownIn = (audit: BridgeAudit | null, session: AuditSession): ReviewData["shown"] =>
  audit === null || audit.selected === null || audit.selected.session !== session.session
    ? null
    : {
        session,
        detail: audit.selected,
        patrols: audit.patrols.filter(({ sessionId }) => sessionId === session.sessionId),
      };

/** The first read can name an older session. The second one can only meet a change in between. */
const DETAIL_READS = 2;

/**
 * The project with the wanted session, and the sessions of the scopes. `lastHandle` is the session
 * that was shown last. If it is still the right one, the project is read only once.
 */
export const readReview = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
  target: ReviewTarget,
  lastHandle: string | null,
): Effect.fn.Return<
  { readonly summary: ReviewSummary; readonly handle: string | null },
  YoyoRequestError
> {
  const { checkoutId, threadId, sessionId } = target;
  const readProject = (session: string | null) =>
    readModule(bridge, routeOf("/v1/audit", { checkoutId, threadId, session }), BridgeAudit);
  const [atOnce, scopes] = yield* Effect.all(
    [readProject(lastHandle), readModule(bridge, "/v1/audit", BridgeAudit)],
    { concurrency: 2 },
  );
  const isHandleGone = lastHandle !== null && atOnce.pages.length === 0;
  let project = isHandleGone ? yield* readProject(null) : atOnce;
  const scoped = joinAudit(scopes)?.sessions ?? [];

  const unreadable = ({ first }: Pages<BridgeAudit>) => {
    const { status, revision } = headOf(first, null);
    // The list is there, but not the session that it names. That is not an empty page.
    const isListed = isReadable(status);
    return {
      summary: {
        target,
        status: isListed ? "error" : status,
        revision,
        data: null,
        complete: false,
      },
      handle: null,
    } as const;
  };
  for (let details = 0; ; details += 1) {
    const audit = joinAudit(project);
    if (audit === null) {
      const { first } = project;
      return {
        summary: { target, ...headOf(first, null), data: null, complete: false },
        handle: null,
      };
    }
    const session = pickSession([...audit.sessions, ...scoped], sessionId);
    const isWhole = project.end === "complete" && scopes.end === "complete";
    const found = (shown: ReviewData["shown"], complete: boolean) => ({
      summary: {
        target,
        ...headOf(project.first, audit),
        data: { audit, scoped, shown },
        complete,
      },
      handle: shown === null || shown.session.scoped ? null : shown.session.session,
    });
    if (session === null) return found(null, isWhole);
    if (session.scoped) {
      const detail = yield* readModule(
        bridge,
        routeOf("/v1/audit", { session: session.session }),
        BridgeAudit,
      );
      const shown = shownIn(joinAudit(detail), session);
      return shown === null ? unreadable(detail) : found(shown, isWhole);
    }
    const shown = shownIn(audit, session);
    if (shown !== null) return found(shown, isWhole);
    if (details === DETAIL_READS) return unreadable(project);
    project = yield* readProject(session.session);
  }
});

export const readRetry = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
  target: RetryTarget,
): Effect.fn.Return<RetrySummary, YoyoRequestError> {
  const { checkoutId, threadId } = target;
  const route = routeOf("/v1/retry", { checkoutId, threadId });
  const { first, pages, end } = yield* readModule(bridge, route, BridgeRetry);
  const [head] = pages;
  const data =
    head === undefined
      ? null
      : {
          // `combos` has no pages, so every page has all of them.
          ...head,
          runs: pages.flatMap((page) => page.runs),
          snapshots: pages.flatMap((page) => page.snapshots),
          sessions: pages.flatMap((page) => page.sessions),
        };
  return { target, ...headOf(first, data), data, complete: end === "complete" };
});

export const readModels = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
  target: ModelsTarget,
): Effect.fn.Return<ModelsSummary, YoyoRequestError> {
  const { checkoutId, threadId, taskId } = target;
  const route = routeOf("/v1/models", { checkoutId, threadId, taskId });
  const { first, pages, end } = yield* readModule(bridge, route, BridgeModels);
  const data = pages[0] ?? null;
  return { target, ...headOf(first, data), data, complete: end === "complete" };
});

/** The uses of the standing rules from `offset` on. Null without a readable answer. */
export const readUses = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
  { checkoutId, threadId }: ReviewTarget,
  offset: number,
) {
  const path = routeOf("/v1/audit", { checkoutId, threadId, usageOffset: offset });
  const envelope = yield* bridge.request({ method: "GET", path });
  if (envelope.error !== undefined || !isReadable(envelope.status)) return null;
  const audit = yield* decodeBridgeData(BridgeAudit, envelope).pipe(
    Effect.orElseSucceed(() => null),
  );
  return audit?.usage ?? null;
});

/** The changed files of one candidate. Null without a readable answer. */
export const readFiles = Effect.fnUntraced(function* (
  bridge: BridgeConnection,
  { target: { checkoutId, threadId }, sessionId, candidateId }: FilesRequest,
): Effect.fn.Return<CandidateFiles | null, YoyoRequestError> {
  const route = routeOf("/v1/retry", { checkoutId, threadId, sessionId, candidateId });
  const { first, pages, end } = yield* readModule(bridge, route, BridgeRetryFiles);
  if (first === null || pages.length === 0 || !isReadable(first.status)) return null;
  return { files: pages.flatMap(({ files }) => files), isComplete: end === "complete" };
});
