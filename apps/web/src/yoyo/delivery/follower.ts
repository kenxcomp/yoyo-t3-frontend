import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import { listsEveryTask } from "../connection/model";
import { type AttemptRow, AttemptStore } from "./attempts";
import type { DeliveryPhase } from "./delivery";
import { hasHubMoved } from "./evidence";
import type { ModuleAccess, ModuleRead } from "./moduleAccess";
import { findTask, moduleOf, openItems, type Subject, subjectOf } from "./subject";
import { YoyoThreads } from "./threads";
import { isTextOpen, ownRows, type Track, type Tracks } from "./tracks";

const OFTEN_FOR_MS = 60_000;
const OFTEN_MS = 2_000;
const RARELY_MS = 10_000;
const FOLLOW_FOR_MS = 30 * 60_000;
const KEEP_ROWS_FOR_MS = 30 * 24 * 60 * 60_000;
const LOOKUPS_AT_ONCE = 4;

const isFollowed = ({ status }: DeliveryPhase) =>
  status === "unknown" || status === "waiting" || status === "slow" || status === "cleaning_up";

const isWhole = (read: ModuleRead) =>
  read.module === "groups" ? listsEveryTask(read.summary) : read.summary.complete;

/** Whether this complete read still offers what the row is about. Unclear counts as open. */
const isStillOpen = ({ about }: Subject, read: ModuleRead): boolean => {
  if ("taskId" in about) {
    if (read.module !== "groups" || read.summary.data === null) return true;
    const isListed = read.summary.data.groups.some(
      ({ groupId, tasks }) =>
        groupId === about.groupId && tasks.some(({ taskId }) => taskId === about.taskId),
    );
    const found = findTask(read.summary.data.groups, about);
    return isListed && found?.task.reason.code !== "settled";
  }
  if (read.module !== "hub" || read.summary.data === null) return true;
  const hub = read.summary.data;
  if ("item" in about) return openItems(hub).some(({ version }) => version === about.item);
  if ("request" in about) return hub.requests.some(({ version }) => version === about.request);
  return false;
};

/** Looks for the messages that were sent, until their records say how they ended. */
export const makeFollower = Effect.fnUntraced(function* (tracks: Tracks, modules: ModuleAccess) {
  const store = yield* AttemptStore;
  const threads = yield* YoyoThreads;
  const wake = yield* Queue.sliding<void>(1);
  let hasSynced = false;

  const follow = Effect.fnUntraced(function* (track: Track, from: "now" | "send") {
    const now = yield* Clock.currentTimeMillis;
    if (from === "now") track.followFrom = now;
    track.nextAt = now;
    yield* Queue.offer(wake, undefined);
  });

  const followAdopted = (track: Track) =>
    isFollowed(track.delivery.phase)
      ? follow(track, "send")
      : isTextOpen(track)
        ? follow(track, "now")
        : Effect.void;

  const lookFor = (track: Track) =>
    threads
      .find(track.row.threadId, track.row.messageId)
      .pipe(Effect.tap((lookup) => tracks.judgeLookup(track, lookup)));

  const scheduleNext = Effect.fnUntraced(function* (track: Track) {
    const { phase, text } = track.delivery;
    if (tracks.get(track.delivery.key) !== track) return;
    const now = yield* Clock.currentTimeMillis;
    const elapsed = now - track.followFrom;
    // The bridge asks Git for every read of a retry.
    const isFast = track.subject.kind !== "retry";
    track.nextAt =
      !(isFollowed(phase) || isTextOpen(track)) || elapsed >= FOLLOW_FOR_MS
        ? null
        : now + (isFast && elapsed < OFTEN_FOR_MS ? OFTEN_MS : RARELY_MS);
    // Neither the conversation nor the module shows it, so the user may enter it again.
    const { proof } = track;
    if (phase.status === "unknown" && text === null && !proof.found && !hasHubMoved(proof)) {
      yield* tracks.setPhase(track, { status: "unknown", canEnterAgain: true });
    }
    if (phase.status === "waiting" && track.nextAt === null) {
      yield* tracks.setPhase(track, { status: "slow" });
    }
  });

  const look = Effect.fnUntraced(function* (due: ReadonlyArray<Track>) {
    yield* Effect.forEach(
      due.filter(({ delivery }) => delivery.phase.status !== "cleaning_up"),
      lookFor,
      { concurrency: LOOKUPS_AT_ONCE, discard: true },
    );
    const open = due.filter(({ delivery }) => isFollowed(delivery.phase));
    // Every read reaches `observe` before it returns.
    const about = (module: ReturnType<typeof moduleOf>) =>
      open.filter(({ subject }) => moduleOf(subject) === module);
    if (about("hub").length > 0) yield* modules.read("hub");
    if (about("groups").length > 0) yield* modules.read("groups");
    const threadIds = new Set(about("retry").map(({ row }) => row.threadId));
    yield* Effect.forEach(threadIds, modules.readRetry, { discard: true });
  });

  const step = Effect.fnUntraced(function* (due: ReadonlyArray<Track>) {
    for (const track of due) track.nextAt = Number.POSITIVE_INFINITY;
    yield* look(due).pipe(
      Effect.catchDefect(() =>
        Effect.logError("A look for sent Yoyo messages failed unexpectedly."),
      ),
    );
    // A `lookAgain` during the look has set its own time.
    yield* Effect.forEach(
      due.filter(({ nextAt }) => nextAt === Number.POSITIVE_INFINITY),
      scheduleNext,
      { discard: true },
    );
  });

  const run = Effect.gen(function* () {
    while (true) {
      const now = yield* Clock.currentTimeMillis;
      const times = tracks.all().flatMap(({ nextAt }) => (nextAt === null ? [] : [nextAt]));
      const next = Math.min(...times, Number.POSITIVE_INFINITY);
      if (next > now) {
        const woken = Queue.take(wake);
        yield* next === Number.POSITIVE_INFINITY ? woken : Effect.timeoutOption(woken, next - now);
        continue;
      }
      yield* step(tracks.all().filter(({ nextAt }) => nextAt !== null && nextAt <= now));
    }
  });
  yield* Effect.forkScoped(run);

  /** Takes over the rows of an earlier renderer and of other windows. */
  const sync = Effect.fnUntraced(function* (read: ModuleRead) {
    const environmentId = yield* threads.environmentId;
    if (environmentId === null) return;
    const rows = yield* store.all.pipe(Effect.orElseSucceed(() => new Map<string, AttemptRow>()));
    const now = yield* Clock.currentTimeMillis;
    hasSynced = true;
    for (const { stored, key, row } of ownRows(environmentId, rows)) {
      const subject = subjectOf(key);
      if (subject === null) continue;
      const isOld = now - row.sentAt > KEEP_ROWS_FOR_MS;
      // The data of a retry is never read for all conversations.
      const isOver = subject.kind === "retry" || (isWhole(read) && !isStillOpen(subject, read));
      if (isOld && isOver) {
        yield* store.remove(stored).pipe(Effect.ignore);
        tracks.drop(key);
        continue;
      }
      const known = tracks.get(key);
      const track = tracks.adopt(environmentId, key, row);
      if (track !== null && track !== known) yield* followAdopted(track);
    }
    yield* tracks.publish;
  });

  return {
    follow,
    followAdopted,
    lookFor,
    observe: Effect.fnUntraced(function* (read: ModuleRead) {
      if (read.summary.complete || !hasSynced) yield* sync(read);
      for (const track of tracks.all()) {
        const wasOpen = isTextOpen(track);
        yield* tracks.judgeRead(track, read);
        if (!wasOpen && isTextOpen(track)) yield* follow(track, "now");
      }
    }),
    lookAgain: Effect.fnUntraced(function* (key: string) {
      const track = tracks.get(key);
      if (track !== null && isFollowed(track.delivery.phase)) yield* follow(track, "now");
    }),
  };
});
export type Follower = Effect.Success<ReturnType<typeof makeFollower>>;
