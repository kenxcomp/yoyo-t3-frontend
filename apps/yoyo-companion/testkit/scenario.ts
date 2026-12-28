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

export const sessionScenario = Effect.gen(function* () {
  yield* TestClock.setTime(1_000_000);
  const scenario = yield* bridgeScenario();
  const approvals = controlledApproval();
  const layer = SessionServer.layer.pipe(
    Layer.provide(Layer.mergeAll(scenario.bridgeLayer, scenario.frontendLayer, approvals.layer)),
  );
  const scope = yield* Scope.fork(yield* Scope.Scope);
  const context = yield* Layer.buildWithScope(layer, scope);
  return {
    ...scenario,
    approvals,
    endpoint: Context.get(context, SessionServer.SessionServer).endpoint,
    stop: Scope.close(scope, Exit.void),
  };
});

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
