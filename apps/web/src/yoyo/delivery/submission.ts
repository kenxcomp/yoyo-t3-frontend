import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { attemptKey, AttemptRow, AttemptStore, isSameSend } from "./attempts";
import {
  deliveryKey,
  type DeliveryPhase,
  type PrepareResult,
  sendFailure,
  type Submission,
  submissionKey,
  type SubmitResult,
} from "./delivery";
import { hasHubMoved } from "./evidence";
import type { Follower } from "./follower";
import { messageIdentity } from "./identity";
import { prepareReply, prepareSettle, readMessage, refused } from "./instructions";
import type { ModuleAccess } from "./moduleAccess";
import { requireRetry } from "./retryMessage";
import { endOf } from "./rules";
import {
  type ClickedRequest,
  isTakenChoice,
  moduleOf,
  type Subject,
  subjectOf,
  taskOf,
} from "./subject";
import {
  hasReply,
  knownHubTarget,
  needsIdleHub,
  requireHub,
  requireLead,
  requireOpenGate,
  type Target,
  withCurrentRepository,
  workingGate,
} from "./targets";
import { YoyoThreads } from "./threads";
import { isTextOpen, ownRows, type Track, type Tracks, withEnd } from "./tracks";

/** T3's own limit for a command is shorter. After this one the outcome is unknown. */
const SEND_LIMIT = "90 seconds";
const RIVAL_STEPS_BACK_WITHIN = "500 millis";
const ALREADY: SubmitResult = { status: "already" };
const SENT: SubmitResult = { status: "sent" };

const isSameRow = Schema.toEquivalence(Schema.NullOr(AttemptRow));

/** The task has its cleanup, or one is on its way. A cleanup that is done is never asked for again. */
const rivalOf = <Row extends { readonly row: AttemptRow }>(others: ReadonlyArray<Row>) =>
  others.find(({ row }) => row.ended === "recorded") ??
  others.find(({ row }) => row.ended === null);

/**
 * What has arrived is never sent again, whatever an older page still offers. Nothing is left to
 * start in a session that is closed or gone.
 */
const isOver = (submission: Submission, row: AttemptRow | null): boolean =>
  row?.ended === "recorded"
    ? submission.kind !== "continue" || isTakenChoice(row, submission.request)
    : submission.kind === "retry" && (row?.ended === "closed" || row?.ended === "unlisted");

/** Whether the page offers the form again for an attempt that has not ended. */
const isOffered = ({ row, isEnding, delivery: { phase } }: Track, current: AttemptRow) =>
  !isEnding &&
  isSameSend(row, current) &&
  (phase.status === "refused_now" || (phase.status === "unknown" && phase.canEnterAgain));

/** The only code of the page that asks T3 to take a message. */
export const makeSubmission = Effect.fnUntraced(function* (
  tracks: Tracks,
  follower: Follower,
  modules: ModuleAccess,
) {
  const store = yield* AttemptStore;
  const threads = yield* YoyoThreads;
  const runFork = yield* FiberSet.makeRuntime<never>();
  const held = new Set<string>();

  /** Runs one step for each lock at a time, in the scope of the session and not of the caller. */
  const exclusively = (key: string, run: Effect.Effect<SubmitResult, SubmitResult>) =>
    Effect.suspend(() => {
      const lock = taskOf(key) ?? key;
      if (held.has(lock)) return Effect.succeed(ALREADY);
      held.add(lock);
      const done = Deferred.makeUnsafe<SubmitResult>();
      runFork(
        run.pipe(
          Effect.catch((result) => Effect.succeed(result)),
          Effect.tap((result) => readAgain(subjectOf(key), result)),
          Effect.catchDefect(() =>
            Effect.logError("A Yoyo message could not be prepared.").pipe(
              Effect.as<SubmitResult>(refused("refused")),
            ),
          ),
          Effect.flatMap((result) =>
            Effect.sync(() => {
              held.delete(lock);
              Deferred.doneUnsafe(done, Effect.succeed(result));
            }),
          ),
        ),
      );
      return Deferred.await(done);
    });

  /** The page then shows what the bridge has now. The checks of a retry have just read it. */
  const readAgain = (subject: Subject | null, result: SubmitResult | PrepareResult) => {
    const module = subject === null ? "hub" : moduleOf(subject);
    const isOutdated =
      result.status === "refused" &&
      (result.reason === "state_changed" ||
        result.reason === "chat_only" ||
        result.reason === "target_moved");
    return isOutdated && module !== "retry" ? modules.read(module) : Effect.void;
  };

  const showRow = Effect.fnUntraced(function* (
    environmentId: string,
    key: string,
    row: AttemptRow | null,
  ) {
    if (row === null) {
      // The row is gone, for example with the browser's data. The next click is attempt 1.
      tracks.drop(key);
    } else {
      const known = tracks.get(key);
      const track = tracks.adopt(environmentId, key, row);
      if (track !== null && track !== known) yield* follower.followAdopted(track);
    }
    yield* tracks.publish;
    return ALREADY;
  });

  /** Gives the row as it is now, after an end that could not be written before. */
  const readRow = (stored: string, key: string) => {
    const track = tracks.get(key);
    const end = track === null ? null : endOf(track.delivery.phase);
    return store
      .update(stored, track === null || end === null ? () => null : withEnd(track.row, end))
      .pipe(Effect.mapError(() => refused("not_recordable")));
  };

  /** Writes `next` only over `expected`. False if another window was faster. */
  const writeRow = Effect.fnUntraced(function* (
    stored: string,
    expected: AttemptRow | null,
    next: AttemptRow,
  ) {
    let isWritten = false;
    const row = yield* store
      .update(stored, (current) => {
        isWritten = isSameRow(current, expected);
        return isWritten ? next : null;
      })
      .pipe(Effect.mapError(() => refused("not_recordable")));
    return { isWritten: isWritten && isSameRow(row, next), row };
  });

  const otherCleanups = Effect.fnUntraced(function* (environmentId: string, key: string) {
    const task = taskOf(key);
    if (task === null) return [];
    for (const track of tracks.all()) {
      // T3 took nothing of it. Its preview is outdated, so nobody can enter it again.
      const isRefused = track.delivery.phase.status === "refused_now";
      const other = track.delivery.key;
      if (isRefused && other !== key && taskOf(other) === task) {
        yield* tracks.setPhase(track, { status: "not_sent" });
      }
    }
    const rows = yield* store.all.pipe(Effect.mapError(() => refused("not_recordable")));
    return ownRows(environmentId, rows).filter(
      (row) => row.key !== key && taskOf(row.key) === task,
    );
  });

  const send = Effect.fnUntraced(function* (track: Track, text: string) {
    const { threadId, commandId, messageId } = track.row;
    const phase = yield* threads.send({ threadId, text, commandId, messageId }).pipe(
      Effect.timeoutOption(SEND_LIMIT),
      Effect.map((sent): DeliveryPhase => {
        if (Option.isNone(sent)) return { status: "unknown", canEnterAgain: false };
        track.proof = { ...track.proof, found: true };
        return track.subject.kind === "new-request"
          ? { status: "sent" }
          : { status: "waiting", passedOn: false };
      }),
      Effect.catchTags({
        MessageNotConfirmed: ({ cause }) => Effect.succeed<DeliveryPhase>(sendFailure(cause)),
      }),
      Effect.catchDefect(() =>
        Effect.succeed<DeliveryPhase>({ status: "unknown", canEnterAgain: false }),
      ),
    );
    yield* tracks.setPhase(track, phase);
    const { status } = track.delivery.phase;
    if (status === "unknown" || status === "waiting" || isTextOpen(track)) {
      yield* follower.follow(track, "now");
    }
    return SENT;
  });

  const submitNow = Effect.fnUntraced(function* (
    submission: Submission,
    key: string,
    subject: Subject,
  ): Effect.fn.Return<SubmitResult, SubmitResult> {
    const environmentId = yield* threads.environmentId;
    if (environmentId === null) return { status: "blocked", gate: "offline" };
    const needsIdle = needsIdleHub(submission);
    const whenWorking = workingGate(subject, needsIdle);
    const cleanup = submission.kind === "settle" ? submission.task : null;
    if (cleanup !== null && cleanup.leadThreadId === null) return refused("target_moved");
    const ownThread =
      submission.kind === "retry" ? submission.threadId : (cleanup?.leadThreadId ?? null);
    const target: Target =
      ownThread === null ? yield* knownHubTarget(modules) : { threadId: ownThread, epoch: null };
    yield* requireOpenGate(threads, target.threadId, whenWorking);

    const stored = attemptKey(environmentId, key);
    const row = yield* readRow(stored, key);
    if ((row?.attempt ?? 0) !== submission.shownAttempt) {
      return yield* showRow(environmentId, key, row);
    }
    if (isOver(submission, row)) {
      const module = moduleOf(subject);
      yield* module === "retry" ? modules.readRetry(target.threadId) : modules.read(module);
      return yield* showRow(environmentId, key, row);
    }
    const before = tracks.get(key);
    if (row !== null && row.ended === null) {
      const isSameTarget = row.threadId === target.threadId && row.epoch === target.epoch;
      if (!isSameTarget || before === null || !isOffered(before, row))
        return yield* showRow(environmentId, key, row);
    }
    const others = yield* otherCleanups(environmentId, key);
    const earlier = rivalOf(others);
    if (earlier !== undefined) return yield* showRow(environmentId, earlier.key, earlier.row);

    const message = yield* readMessage(modules, submission);
    if (message.threadId !== target.threadId) return refused("target_moved");
    const isAgain = row !== null && row.ended === null;
    const attempt = row === null ? 1 : isAgain ? row.attempt : row.attempt + 1;
    const identity = yield* messageIdentity(environmentId, key, attempt);
    const clickedRequest: ClickedRequest =
      submission.kind === "continue" ? submission.request : { state: "choosing" };
    let isReplied = false;
    if (submission.kind === "retry") {
      const { threadId, sessionId, folder } = submission;
      yield* requireRetry(modules, threadId, sessionId, folder);
    } else if (cleanup === null) {
      const hub = yield* requireHub(modules, target, subject, clickedRequest);
      isReplied = hasReply(hub, subject);
    } else {
      const hasEarlier = row !== null || others.length > 0;
      yield* requireLead(modules, cleanup, target.threadId, hasEarlier);
    }
    yield* requireOpenGate(threads, target.threadId, whenWorking);
    // The new read may have shown what became of the attempt that would be entered again.
    if (isAgain && !(before !== null && isOffered(before, row))) {
      return yield* showRow(environmentId, key, row);
    }
    // The hub has an answer from elsewhere, and the page shows it after this read.
    if (isReplied) return ALREADY;

    const now = yield* Clock.currentTimeMillis;
    const next: AttemptRow = {
      attempt,
      ...target,
      ...identity,
      sentAt: now,
      ended: null,
      ...(submission.kind === "continue" ? { continuation: submission.request.continuation } : {}),
      ...(submission.kind === "retry" ? { folder: submission.folder } : {}),
    };
    const reserved = yield* writeRow(stored, row, next);
    if (!reserved.isWritten) return yield* showRow(environmentId, key, reserved.row);
    if (cleanup !== null && !isAgain) {
      // A row has its own lock, but the task takes one message whatever its preview was. Every
      // window reserves before it looks, so of two at the same time at least one sees the other.
      const findRival = otherCleanups(environmentId, key).pipe(Effect.map(rivalOf));
      let rival = yield* findRival;
      if (rival?.row.ended === null && key < rival.key) {
        // Of two that see each other, the other one steps back.
        yield* Effect.sleep(RIVAL_STEPS_BACK_WITHIN);
        rival = yield* findRival;
      }
      if (rival !== undefined) {
        yield* store.update(stored, withEnd(next, "not_sent")).pipe(Effect.ignore);
        return yield* showRow(environmentId, rival.key, rival.row);
      }
    }
    // After an unknown outcome T3 may have the earlier text of this attempt, so none is claimed.
    const isTextKnown =
      !isAgain ||
      (before?.delivery.phase.status === "refused_now" && before.delivery.text !== null);
    const track = tracks.begin({
      environmentId,
      key,
      clickedRequest,
      needsIdleHub: needsIdle,
      cleanup,
      sentText: message.text,
      isWanted: true,
      isTextRead: false,
      row: next,
      text: isTextKnown ? message.text : null,
      phase: { status: "sending" },
      followFrom: now,
    });
    if (track === null) return refused("refused");
    yield* tracks.publish;
    return yield* send(track, message.text);
  });

  /** The checks of a submission for a message whose text and target are fixed. */
  const requireSameTarget = Effect.fnUntraced(function* (
    track: Track,
  ): Effect.fn.Return<void, SubmitResult> {
    const { row, subject, cleanup } = track;
    const whenWorking = workingGate(subject, track.needsIdleHub);
    let isReplied = false;
    if ("retrySession" in subject.about) {
      yield* requireOpenGate(threads, row.threadId, whenWorking);
      yield* requireRetry(modules, row.threadId, subject.about.retrySession, row.folder);
    } else if (cleanup === null) {
      const target = yield* knownHubTarget(modules);
      if (target.threadId !== row.threadId || target.epoch !== row.epoch) {
        return yield* Effect.fail(refused("target_moved"));
      }
      yield* requireOpenGate(threads, row.threadId, whenWorking);
      const hub = yield* requireHub(modules, row, subject, track.clickedRequest);
      isReplied = hasReply(hub, subject);
    } else {
      yield* requireOpenGate(threads, row.threadId, whenWorking);
      const current = yield* withCurrentRepository(modules, cleanup);
      const { preview } = yield* prepareSettle(modules, current);
      if (deliveryKey.settle(current, preview) !== track.delivery.key) {
        return yield* Effect.fail({ status: "cleanup_changed", preview } as const);
      }
      yield* requireLead(modules, current, row.threadId, false);
    }
    yield* requireOpenGate(threads, row.threadId, whenWorking);
    if (isReplied) return yield* Effect.fail(ALREADY);
  });

  const isUnknown = (track: Track) =>
    tracks.get(track.delivery.key) === track &&
    !track.isEnding &&
    track.delivery.phase.status === "unknown";

  const checkNow = Effect.fnUntraced(function* (
    key: string,
  ): Effect.fn.Return<SubmitResult, SubmitResult> {
    const track = tracks.get(key);
    if (track === null || !isUnknown(track)) return ALREADY;
    const lookup = yield* follower.lookFor(track);
    if (lookup.status === "found") {
      yield* follower.lookAgain(key);
      return SENT;
    }
    const { text } = track.delivery;
    if (text === null) {
      if (isUnknown(track) && !hasHubMoved(track.proof)) {
        yield* tracks.setPhase(track, { status: "unknown", canEnterAgain: true });
      }
      return ALREADY;
    }
    if ((yield* threads.environmentId) !== track.environmentId) {
      return { status: "blocked", gate: "offline" };
    }
    yield* requireSameTarget(track);
    // The reads of these checks, or a look in the meantime, may have found how it ended.
    if (!isUnknown(track)) return ALREADY;
    const now = yield* Clock.currentTimeMillis;
    const next: AttemptRow = { ...track.row, sentAt: now };
    const stored = attemptKey(track.environmentId, key);
    const reserved = yield* writeRow(stored, track.row, next);
    if (!reserved.isWritten) return yield* showRow(track.environmentId, key, reserved.row);
    if (!isUnknown(track)) return ALREADY;
    track.row = next;
    track.followFrom = now;
    yield* tracks.setPhase(track, { status: "sending" });
    return yield* send(track, text);
  });

  return {
    submit: (submission: Submission) => {
      const key = submissionKey(submission);
      const subject = subjectOf(key);
      return subject === null
        ? Effect.succeed<SubmitResult>(refused("refused"))
        : exclusively(key, submitNow(submission, key, subject));
    },
    checkAgain: (key: string) => exclusively(key, checkNow(key)),
    prepareAnswer: Effect.fn("Deliveries.prepareAnswer")(
      function* (item: HubItem, answer: HubAnswer) {
        const { threadId } = yield* knownHubTarget(modules);
        yield* requireOpenGate(threads, threadId, "hub_working");
        const preview = yield* prepareReply(modules, item, answer);
        return { status: "prepared", preview } satisfies PrepareResult;
      },
      Effect.catch((result) => readAgain(null, result).pipe(Effect.as(result))),
    ),
  };
});
