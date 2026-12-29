import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { attemptKey, AttemptStore, type AttemptRow, isSameSend } from "./attempts";
import type { CleanupTask, Delivery, DeliveryPhase } from "./delivery";
import { type Evidence, type Judgment, NO_PROOF, type Proof } from "./evidence";
import type { ModuleRead } from "./moduleAccess";
import { endOf, judgeLookup, judgeRead, phaseOfEnd } from "./rules";
import { type ClickedRequest, type Subject, subjectOf } from "./subject";
import type { MessageLookup } from "./threads";

const isSamePhase = (left: DeliveryPhase, right: DeliveryPhase) =>
  JSON.stringify(left) === JSON.stringify(right);

/** One attempt as this window knows it. Another attempt or a new send gets a new object. */
export interface Track {
  readonly environmentId: string;
  readonly subject: Subject;
  /** That of the last send, whichever window has made it. */
  clickedRequest: ClickedRequest;
  /** The hub refuses this message while it works. */
  readonly needsIdleHub: boolean;
  /** Only a cleanup that this window has sent. */
  readonly cleanup: CleanupTask | null;
  /** The text that this window has sent last. T3 can have another one for the same attempt. */
  readonly sentText: string | null;
  /** The page has offered this attempt before it ended, so the user wants to know what T3 has. */
  readonly isWanted: boolean;
  /** The text of the delivery comes from T3, and not only from a send of this window. */
  isTextRead: boolean;
  row: AttemptRow;
  delivery: Delivery;
  proof: Proof;
  followFrom: number;
  /** Null while nobody looks for the message. */
  nextAt: number | null;
  /** Its end is being written, so nothing else may judge it. */
  isEnding: boolean;
}

/**
 * T3 has a request, but not every text that was entered for it is the same. Its end can come from
 * another window, so the text is looked for on its own.
 */
export const isTextOpen = ({ subject, isWanted, delivery: { phase, text } }: Track): boolean =>
  subject.kind === "new-request" && phase.status === "sent" && isWanted && text === null;

type TrackStart = Omit<Track, "delivery" | "proof" | "nextAt" | "isEnding" | "subject"> & {
  readonly key: string;
  readonly text: string | null;
  readonly phase: DeliveryPhase;
};

const decodeStoredKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);
/** The rows of one environment with their logical keys. */
export const ownRows = (environmentId: string, rows: ReadonlyMap<string, AttemptRow>) =>
  [...rows].flatMap(([stored, row]) => {
    const parts = Option.getOrNull(decodeStoredKey(stored));
    return parts?.[0] === environmentId ? [{ stored, key: parts[1], row }] : [];
  });

/**
 * `row` with this end. An arrival counts for every send of the attempt and replaces every other end.
 * All other ends are only written for the send that they are about, and never over another end.
 */
export const withEnd =
  (ended: AttemptRow, end: AttemptRow["ended"]) =>
  (current: AttemptRow | null): AttemptRow | null =>
    current !== null &&
    (end === "recorded"
      ? current.ended !== end &&
        current.attempt === ended.attempt &&
        current.threadId === ended.threadId
      : current.ended === null && isSameSend(current, ended))
      ? { ...current, ended: end }
      : null;

/** The deliveries of this window. Only this file changes a phase. */
export const makeTracks = Effect.gen(function* () {
  const store = yield* AttemptStore;
  const state = yield* SubscriptionRef.make<ReadonlyMap<string, Delivery>>(new Map());
  const tracks = new Map<string, Track>();

  const publish = Effect.suspend(() => {
    const shown = SubscriptionRef.getUnsafe(state);
    const isSame =
      shown.size === tracks.size &&
      [...tracks].every(([key, track]) => shown.get(key) === track.delivery);
    return isSame
      ? Effect.void
      : SubscriptionRef.set(
          state,
          new Map([...tracks].map(([key, track]) => [key, track.delivery])),
        );
  });

  const isCurrent = (track: Track) => tracks.get(track.delivery.key) === track;

  const begin = ({ key, text, phase, ...start }: TrackStart): Track | null => {
    const subject = subjectOf(key);
    if (subject === null) return null;
    const { attempt, threadId } = start.row;
    const track: Track = {
      ...start,
      subject,
      delivery: {
        key,
        ...subject,
        attempt,
        threadId,
        text,
        phase,
        ...(start.row.continuation === undefined ? {} : { continuation: start.row.continuation }),
        ...(start.sentText !== null && text === null ? { isEarlierText: true } : {}),
      },
      proof: NO_PROOF,
      nextAt: null,
      isEnding: false,
    };
    tracks.set(key, track);
    return track;
  };

  /** The delivery of a later send. Its text is only known here if T3 has shown it. */
  const takeOver = (track: Track, { attempt, threadId, continuation }: AttemptRow) => {
    track.isTextRead &&= attempt === track.row.attempt;
    const text = track.isTextRead ? {} : { text: null, isEarlierText: true };
    const asked = continuation === undefined ? {} : { continuation };
    const { continuation: _earlier, ...delivery } = track.delivery;
    track.delivery = { ...delivery, attempt, threadId, ...asked, ...text };
    track.clickedRequest = { state: track.clickedRequest.state, ...asked };
  };

  /** An end is written before it is shown. The row then says in every window what has ended. */
  const setPhase = Effect.fnUntraced(function* (
    track: Track,
    phase: DeliveryPhase,
  ): Effect.fn.Return<void> {
    const end = endOf(phase);
    let shown = phase;
    if (end !== null) {
      track.isEnding = true;
      const key = attemptKey(track.environmentId, track.delivery.key);
      // Without a readable row the next click writes this end, see `withEnd` in the submission.
      const written =
        track.row.ended === end
          ? track.row
          : yield* store
              .update(key, withEnd(track.row, end))
              .pipe(Effect.orElseSucceed(() => null));
      track.isEnding = false;
      if (!isCurrent(track)) return;
      const isLater = written !== null && !isSameSend(written, track.row);
      if (isLater && written.ended === null && end !== "recorded") {
        // This end says nothing about the later send, which the next read takes over.
        return yield* setPhase(track, { status: "unknown", canEnterAgain: false });
      }
      if (written !== null && (!isLater || written.ended !== null)) {
        // Another window was first, and what is written counts in all of them.
        if (isLater) takeOver(track, written);
        track.row = written;
        if (written.ended !== null && written.ended !== end) {
          shown = phaseOfEnd(track.subject.kind, written.ended);
        }
      }
      if (!isSamePhase(track.delivery.phase, shown)) track.nextAt = null;
    }
    if (!isSamePhase(track.delivery.phase, shown)) {
      track.delivery = { ...track.delivery, phase: shown };
    }
    yield* publish;
  });

  const apply = Effect.fnUntraced(function* (
    track: Track,
    judge: (evidence: Evidence) => Judgment,
  ) {
    const { phase } = track.delivery;
    if (!isCurrent(track) || track.isEnding || phase.status === "sending") return;
    const judged = judge({ ...track, phase, hasText: track.delivery.text !== null });
    track.proof = judged.proof;
    yield* setPhase(track, judged.phase);
  });

  return {
    state,
    get: (key: string) => tracks.get(key) ?? null,
    all: () => [...tracks.values()],
    begin,
    publish,
    setPhase,
    drop: (key: string) => {
      tracks.delete(key);
    },
    judgeRead: (track: Track, read: ModuleRead) =>
      apply(track, (evidence) => judgeRead(evidence, read)),
    judgeLookup: Effect.fnUntraced(function* (track: Track, lookup: MessageLookup) {
      const now = yield* Clock.currentTimeMillis;
      if (lookup.status === "found" && track.delivery.phase.status !== "sending") {
        track.isTextRead = true;
        if (track.delivery.text !== lookup.text) {
          track.delivery = {
            ...track.delivery,
            text: lookup.text,
            isEarlierText: track.sentText !== null && track.sentText.trim() !== lookup.text.trim(),
          };
        }
      }
      yield* apply(track, (evidence) => judgeLookup(evidence, lookup, now));
    }),
    /** Shows what a row says that this window has not made. Its text is not known here. */
    adopt: (environmentId: string, key: string, row: AttemptRow): Track | null => {
      const known = tracks.get(key);
      if (known !== undefined) {
        const isBusy = known.isEnding || known.delivery.phase.status === "sending";
        // The rows were read a moment ago, and this window may have sent since then.
        const isOlder =
          row.attempt < known.row.attempt ||
          (row.attempt === known.row.attempt && row.sentAt < known.row.sentAt);
        const end = endOf(known.delivery.phase);
        const isSame =
          isSameSend(row, known.row) &&
          // An end that could not be written yet stays, unless another one was written.
          (row.ended === known.row.ended ||
            (end !== null && (row.ended === null || row.ended === end)));
        if (isBusy || isOlder || isSame) return known;
      }
      const subject = subjectOf(key);
      if (subject === null) return null;
      const own = known?.row.attempt === row.attempt ? known : undefined;
      const isTextRead = own?.isTextRead === true;
      const isOwnSend = own !== undefined && isSameSend(own.row, row);
      const isOwnText = isTextRead || isOwnSend;
      return begin({
        key,
        environmentId,
        clickedRequest: isOwnSend
          ? own.clickedRequest
          : // A request offers a choice only in this state.
            { state: own?.clickedRequest.state ?? "choosing", continuation: row.continuation },
        needsIdleHub: own?.needsIdleHub ?? false,
        cleanup: own?.cleanup ?? null,
        sentText: own?.sentText ?? null,
        isWanted: own !== undefined,
        isTextRead,
        row,
        text: isOwnText ? (own?.delivery.text ?? null) : null,
        phase:
          row.ended === null
            ? { status: "unknown", canEnterAgain: false }
            : phaseOfEnd(subject.kind, row.ended),
        followFrom: row.sentAt,
      });
    },
  };
});
export type Tracks = Effect.Success<typeof makeTracks>;
