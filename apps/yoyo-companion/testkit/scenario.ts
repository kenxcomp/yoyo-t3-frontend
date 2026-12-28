import { signPayload } from "@t3tools/yoyo-link/pairing";
import * as Context from "effect/Context";
import * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as BridgeControl from "../src/BridgeControl.ts";
import * as DesktopFrontend from "../src/DesktopFrontend.ts";
import * as SessionServer from "../src/SessionServer.ts";
import { controlledApproval } from "./approval.ts";
import { fakeBridge } from "./bridge.ts";
import { temporaryHome } from "./home.ts";
import { openRenderer, rendererKeys } from "./renderer.ts";
import { controlledStarter } from "./starter.ts";

export const bridgeScenario = Effect.fn("TestScenario.bridge")(function* (short = false) {
  const home = yield* temporaryHome(short);
  const bridge = yield* fakeBridge({
    home: home.home,
    t3Home: home.config.t3Home,
    uid: home.host.uid,
    shortSocketRoot: home.host.shortSocketRoot,
  });
  const starter = controlledStarter(bridge.service);
  const deps = Layer.merge(home.layer, starter.layer);
  const bridgeLayer = BridgeControl.layer.pipe(Layer.provide(deps));
  const frontendLayer = DesktopFrontend.layer.pipe(Layer.provide(home.layer));
  return { home, bridge, starter, bridgeLayer, frontendLayer };
});

/** `renewalsWaitFor` holds back the result of each renewal, without the time limit of a control call. */
export const sessionScenarioWith = Effect.fn("TestScenario.session")(function* (options: {
  readonly renewalsWaitFor?: Effect.Effect<void>;
}) {
  yield* TestClock.setTime(1_000_000);
  const scenario = yield* bridgeScenario();
  const approvals = controlledApproval();
  let renewals = 0;
  const frontendReaders: Array<() => void> = [];
  const frontendLayer = Layer.effect(
    DesktopFrontend.DesktopFrontend,
    Effect.map(DesktopFrontend.DesktopFrontend, (frontend) =>
      DesktopFrontend.DesktopFrontend.of({
        ...frontend,
        read: frontend.read.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              for (const notify of frontendReaders.splice(0)) notify();
            }),
          ),
        ),
      }),
    ),
  ).pipe(Layer.provide(scenario.frontendLayer));
  const bridgeLayer = Layer.effect(
    BridgeControl.BridgeControl,
    Effect.map(BridgeControl.BridgeControl, (bridge) =>
      BridgeControl.BridgeControl.of({
        ...bridge,
        renewLease: (connection, lease) =>
          Effect.suspend(() => {
            renewals++;
            return bridge.renewLease(connection, lease);
          }).pipe(Effect.ensuring(options.renewalsWaitFor ?? Effect.void)),
      }),
    ),
  ).pipe(Layer.provide(scenario.bridgeLayer));
  const layer = SessionServer.layer.pipe(
    Layer.provide(Layer.mergeAll(bridgeLayer, frontendLayer, approvals.layer)),
  );
  const scope = yield* Scope.fork(yield* Scope.Scope);
  const context = yield* Layer.buildWithScope(layer, scope);
  return {
    ...scenario,
    approvals,
    renewals: () => renewals,
    /** Each renewal reads the frontend first, so this shows when a waiting one gets its turn. */
    nextFrontendRead: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      frontendReaders.push(resolve);
      return Effect.promise(() => promise);
    },
    endpoint: Context.get(context, SessionServer.SessionServer).endpoint,
    stop: Scope.close(scope, Exit.void),
  };
});
export const sessionScenario = sessionScenarioWith({});

export const begin = Effect.fn("TestScenario.begin")(function* (
  endpoint: Effect.Success<typeof sessionScenario>["endpoint"],
  keys?: Effect.Success<typeof rendererKeys>,
  resumeOnly = false,
) {
  const renderer = yield* openRenderer(endpoint, keys ?? (yield* rendererKeys));
  const proof = yield* renderer.prove(resumeOnly);
  const token = yield* signPayload("proof", renderer.keys.sign, proof.proof);
  yield* renderer.send({ type: "prove", proof: token });
  return { ...renderer, ...proof };
});

export const approve = Effect.fn("TestScenario.approve")(function* (
  scenario: Effect.Success<typeof sessionScenario>,
  keys?: Effect.Success<typeof rendererKeys>,
) {
  const renderer = yield* begin(scenario.endpoint, keys);
  const waiting = yield* renderer.expectMessage("approval");
  if (waiting.state !== "waiting") throw new Error("Expected the approval dialog to be waiting.");
  const dialog = yield* scenario.approvals.next;
  dialog.answer("allowed");
  yield* renderer.expectMessage("paired");
  return { renderer, dialog };
});
