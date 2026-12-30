import { CommandId } from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2DispatchCommandError } from "@t3tools/contracts/orchestrationV2";
import type { HubItem } from "@t3tools/yoyo-link/hub";
import { expect } from "@effect/vitest";
import * as Deferred from "effect/Deferred";

import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Submission, SubmitResult } from "../../delivery/delivery";
import { submissionKey } from "../../delivery/delivery";
import { MessageNotConfirmed } from "../../delivery/threads";
import type { ModuleTarget } from "../../target/target";
import { fakeBusinessBridge } from "./businessBridge";
import { fakeThreads, memoryAttempts, memoryPlans } from "./businessPorts";
import { type Harness, harness, ready } from "./sessionHarness";

export const worldOf = (bridge = fakeBusinessBridge()) => ({
  bridge,
  threads: fakeThreads(),
  store: memoryAttempts(),
  plans: memoryPlans(),
});

export const openWindow = Effect.fn("BusinessSession.openWindow")(function* (
  world: ReturnType<typeof worldOf>,
  /** Runs before the window connects. */
  prepare: (test: Harness) => void = () => undefined,
) {
  const test = yield* harness({
    threads: world.threads.threads,
    attempts: world.store.attempts,
    planRows: world.plans.planRows,
  });
  test.respond(world.bridge.respond);
  test.registrations.atBridge = world.bridge.register;
  const { placeOf } = test.registrations;
  test.registrations.placeOf = (folder) =>
    world.bridge.state.checkouts === null ? placeOf(folder) : world.bridge.placeOf(folder);
  prepare(test);
  const paired = yield* ready(test);
  const { session } = test;
  const submit = (submission: Submission) => session.deliveries.submit(submission);
  const phase = (submission: Submission) =>
    SubscriptionRef.get(session.deliveries.state).pipe(
      Effect.map((rows) => rows.get(submissionKey(submission))?.phase),
    );
  const accept = Effect.fn("BusinessSession.accept")(function* (submission: Submission) {
    expect(yield* submit(submission)).toEqual({ status: "sent" });
  });
  return { ...world, test, paired, session, submit, phase, accept };
});

/** The page shows this target and has read it. Without that a write is refused. */
export const openWindowOn = Effect.fn("BusinessSession.openWindowOn")(function* (
  world: ReturnType<typeof worldOf>,
  target: ModuleTarget,
  prepare?: (test: Harness) => void,
) {
  const window = yield* openWindow(world, prepare);
  yield* window.session.watchTargets([target]);
  yield* window.session.refreshTargets([target]);
  return window;
});

export const answerTo = (
  item: HubItem,
  shownAttempt = 0,
  text = "Keep the existing schedule",
): Submission => ({
  kind: "answer",
  item,
  answer: { text },
  confirmed: null,
  shownAttempt,
});

export const checkAgain = (
  window: Effect.Success<ReturnType<typeof openWindow>>,
  submission: Submission,
) => window.session.deliveries.checkAgain(submissionKey(submission));

export const showRecord = (
  window: Effect.Success<ReturnType<typeof openWindow>>,
  submission: Submission,
) => window.session.deliveries.lookAgain(submissionKey(submission));

const encodeDispatch = Schema.encodeSync(OrchestrationV2DispatchCommandError);
const decodeDispatch = Schema.decodeSync(OrchestrationV2DispatchCommandError);

export const wireError = (commandId: string, causeName: string, message = "Fixture refusal") => {
  const cause = new Error(message);
  cause.name = causeName;
  const error = new OrchestrationV2DispatchCommandError({
    commandId: CommandId.make(commandId),
    commandType: "thread.turn.start",
    message: "Dispatch failed",
    cause,
  });
  const wire = encodeDispatch(error);
  return new MessageNotConfirmed({
    cause: decodeDispatch(wire),
  });
};

export const raceWindowAcrossTakeover = Effect.fn("BusinessSession.raceWindowAcrossTakeover")(
  function* (firstSendsBeforeMove: boolean) {
    const world = worldOf();
    const oldWindow = yield* openWindow(world);
    const currentWindow = yield* openWindow(world);
    const item = world.bridge.state.hub.active;
    if (!item) throw new Error("Expected an open fixture item");
    const answer = answerTo(item);
    const held = firstSendsBeforeMove ? null : yield* holdInstruction(world.bridge);
    const first = yield* oldWindow
      .submit(answer)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    if (held === null) {
      expect(yield* Fiber.join(first)).toEqual({ status: "sent" });
    } else {
      yield* awaitMilestone(held.entered, first);
    }
    const hub = world.bridge.state.hub;
    world.bridge.state.hub = {
      ...hub,
      registration: { ...hub.registration, threadId: "hub-next", epoch: "0-2" },
    };
    yield* currentWindow.session.refreshHub;
    const competing = yield* currentWindow.submit(answerTo(item, 0, "Different answer"));
    expect(competing).toEqual({ status: firstSendsBeforeMove ? "already" : "sent" });
    if (held !== null) {
      held.release();
      expect(yield* Fiber.join(first)).toMatchObject({ status: "refused", reason: "target_moved" });
    }
    const receivingThread = firstSendsBeforeMove ? "hub-original" : "hub-next";
    const reloaded = yield* openWindow(world);
    expect(yield* reloaded.submit(answer)).toEqual({ status: "already" });
    expect([...world.store.rows.values()]).toMatchObject([
      { attempt: 1, threadId: receivingThread },
    ]);
    expect(world.threads.sends.map(({ threadId }) => threadId)).toEqual([receivingThread]);
  },
);

export const awaitMilestone = (
  entered: Deferred.Deferred<void>,
  fiber: Fiber.Fiber<SubmitResult>,
) =>
  Effect.raceFirst(
    Deferred.await(entered),
    Fiber.join(fiber).pipe(
      Effect.tap((result) => Effect.sync(() => expect(result).toEqual({ status: "sent" }))),
      Effect.asVoid,
    ),
  );

export const holdInstruction = Effect.fn("BusinessSession.holdInstruction")(function* (
  bridge: ReturnType<typeof fakeBusinessBridge>,
) {
  const entered = yield* Deferred.make<void>();
  const resume = Promise.withResolvers<void>();
  const previous = bridge.hooks.afterAction;
  bridge.hooks.afterAction = async (action, response) => {
    bridge.hooks.afterAction = previous;
    Deferred.doneUnsafe(entered, Effect.void);
    await resume.promise;
    return previous(action, response);
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => resume.resolve()));
  return { entered, release: () => resume.resolve() };
});

export const holdResponse = Effect.fn("BusinessSession.holdResponse")(function* () {
  const entered = yield* Deferred.make<void>();
  const resume = Promise.withResolvers<void>();
  yield* Effect.addFinalizer(() => Effect.sync(() => resume.resolve()));
  return {
    entered,
    release: () => resume.resolve(),
    reply: async (response: Response) => {
      Deferred.doneUnsafe(entered, Effect.void);
      await resume.promise;
      return response;
    },
  };
});

export const awaitWrite = <Result>(
  milestone: Deferred.Deferred<void>,
  fiber: Fiber.Fiber<Result>,
) =>
  Effect.raceFirst(
    Deferred.await(milestone),
    Fiber.join(fiber).pipe(
      Effect.flatMap((result) =>
        Effect.die(new Error(`Write ended before the bridge milestone: ${JSON.stringify(result)}`)),
      ),
    ),
  );
