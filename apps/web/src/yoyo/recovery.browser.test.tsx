import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render, type Screen } from "../../test/render";
import { type Delivery, deliveryKey, type DeliveryPhase } from "./delivery/delivery";
import { GroupsModule } from "./groups/GroupsModule";
import { HubModule } from "./hub/HubModule";
import { MODULE_START } from "./modulePlace";
import {
  answerDelivery,
  group,
  groups,
  hub,
  hubData,
  item,
  preview,
  request,
  task,
} from "./testkit/fixtures";
import { moduleContext, turnOnHub } from "./testkit/moduleContext";

const button = (screen: Screen, name: string) => screen.getByRole("button", { name, exact: true });
const text = (screen: Screen, value: string) => screen.getByText(value, { exact: true });
const question = item();
const inMap = (...deliveries: ReadonlyArray<Delivery>) =>
  new Map(deliveries.map((delivery) => [delivery.key, delivery]));

it("a new request that is entered again after a reload keeps its ID", async () => {
  const id = "02fe419b-1603-4449-9dce-7b9dcec6905a";
  const delivery: Delivery = {
    ...answerDelivery(question, { status: "unknown", canEnterAgain: true }),
    key: deliveryKey.newRequest(id),
    kind: "new-request",
    about: { newRequest: id },
    attempt: 1,
    text: null,
  };
  const context = moduleContext({ deliveries: inMap(delivery) });
  await using screen = await render(<HubModule {...context} hub={hub()} turnOnHub={turnOnHub} />);
  const field = screen.getByRole("textbox", { name: "New request", exact: true });
  await userEvent.fill(field.element(), "Review the billing flow.");
  await userEvent.click(button(screen, "Send").element());
  expect(context.actions.submit).toHaveBeenCalledExactlyOnceWith({
    kind: "new-request",
    id,
    text: "Review the billing flow.",
    shownAttempt: 1,
  });
});

it.each([
  [{ status: "sending" }, "Sending…"],
  [{ status: "unknown", canEnterAgain: false }, "Not clear if it arrived"],
  [{ status: "slow" }, "Answer sent"],
  [{ status: "recorded" }, "Answered"],
] as const satisfies ReadonlyArray<readonly [DeliveryPhase, string]>)(
  "the queue says how far an answer is: $1",
  async (phase, state) => {
    const queued = item({ version: "13:1", label: "#13", summary: "Should we ship today?" });
    const context = moduleContext({ deliveries: inMap(answerDelivery(queued, phase)) });
    await using screen = await render(
      <HubModule
        {...context}
        hub={hub(hubData({ active: question, queue: [queued] }))}
        turnOnHub={turnOnHub}
      />,
    );
    expect(text(screen, state).element()).toBeVisible();
  },
);

it("an unclear message that asks to show an item can be checked again", async () => {
  const lost = answerDelivery(question, { status: "not_recorded", reason: "run_ended" });
  const shown: Delivery = {
    ...answerDelivery(question, { status: "unknown", canEnterAgain: false }),
    key: deliveryKey.showItem(question),
    kind: "show",
  };
  const context = moduleContext({ deliveries: inMap(lost, shown) });
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ active: question }))} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(button(screen, "Check again").element());
  expect(context.actions.checkAgain).toHaveBeenCalledExactlyOnceWith(shown.key);
});

it.each([
  { text: "My answer: Canary", notice: "This message was already sent, not the last one:" },
  { text: null, notice: "An answer was already sent. Its text is in the conversation." },
])("an answer that T3 had before is named: $text", async ({ text: kept, notice }) => {
  const delivery: Delivery = {
    ...answerDelivery(question, { status: "waiting", passedOn: false }),
    text: kept,
    isEarlierText: true,
  };
  await using screen = await render(
    <HubModule
      {...moduleContext({ deliveries: inMap(delivery) })}
      hub={hub(hubData({ active: question }))}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, notice).element()).toBeVisible();
  if (kept !== null) expect(text(screen, kept).element()).toBeVisible();
});

it("a request whose choice was recorded still leads to its conversation", async () => {
  const followup = request({ state: "sent", continuation: null, prompt: null });
  const delivery: Delivery = {
    ...answerDelivery(question, { status: "recorded" }),
    key: deliveryKey.continue(followup),
    kind: "continue",
    about: { request: followup.version },
  };
  const context = moduleContext({ deliveries: inMap(delivery) });
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ requests: [followup] }))} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(button(screen, "Open conversation").element());
  expect(context.actions.openConversation).toHaveBeenCalledExactlyOnceWith({
    request: followup.version,
  });
});

it("a choice for a revised request is off while the hub works", async () => {
  const revised = request({ version: "21:2", continuation: "choose", offers: ["Inventory"] });
  await using screen = await render(
    <HubModule
      {...moduleContext({ hubWorking: true })}
      hub={hub(hubData({ requests: [revised] }))}
      turnOnHub={turnOnHub}
    />,
  );
  expect(button(screen, "Inventory").element()).toBeDisabled();
  expect(
    text(screen, "The hub is working. You can confirm as soon as it is free.").element(),
  ).toBeVisible();
});

const ready = task("billing", {
  finished: true,
  state: "done",
  settle: { available: true, reason: null },
});
const project = group({ tasks: [ready] });
const wrapPlace = { ...MODULE_START, wrap: true };
const cleanup = (digest: string, phase: DeliveryPhase, threadId = "checkout-lead"): Delivery => ({
  key: deliveryKey.settle({ groupId: project.groupId, taskId: ready.taskId }, preview({ digest })),
  kind: "settle",
  about: { groupId: project.groupId, taskId: ready.taskId },
  attempt: 1,
  threadId,
  text: "Confirm cleanup",
  phase,
});
const renderWrapUp = async (...deliveries: ReadonlyArray<Delivery>) => {
  const context = moduleContext({ place: wrapPlace, deliveries: inMap(...deliveries) });
  context.actions.lookAtCleanup.mockResolvedValue({ status: "ready", preview: preview() });
  const screen = await render(
    <GroupsModule
      {...context}
      groups={groups({ groups: [project] })}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  return { context, screen };
};

it("a cleanup of an earlier preview is shown until it ends", async () => {
  const { context, screen } = await renderWrapUp(
    cleanup("earlier-digest", { status: "unknown", canEnterAgain: true }, "earlier-lead"),
  );
  await using _ = screen;
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
  expect(button(screen, "Start cleanup").element()).toBeDisabled();
  await userEvent.click(button(screen, "Open conversation").element());
  expect(context.actions.openConversation).toHaveBeenCalledExactlyOnceWith({
    thread: "earlier-lead",
  });
});

it("a refused preview does not hide the cleanup that is under way", async () => {
  const context = moduleContext({
    place: wrapPlace,
    deliveries: inMap(cleanup("earlier-digest", { status: "slow" }, "earlier-lead")),
  });
  await using screen = await render(
    <GroupsModule
      {...context}
      groups={groups({ groups: [project] })}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  await expect.poll(() => context.actions.lookAtCleanup.mock.settledResults.length).toBe(1);
  expect(text(screen, "Not recorded yet.").element()).toBeVisible();
  await userEvent.click(button(screen, "Open conversation").element());
  expect(context.actions.openConversation).toHaveBeenCalledExactlyOnceWith({
    thread: "earlier-lead",
  });
});

it("after an unrecorded cleanup of an earlier preview, a new look offers the next one", async () => {
  const { context, screen } = await renderWrapUp(
    cleanup("earlier-digest", { status: "not_recorded", reason: "run_ended" }),
  );
  await using _ = screen;
  await userEvent.click(button(screen, "Look again").element());
  await userEvent.click(button(screen, "Start cleanup").element());
  expect(context.actions.startCleanup.mock.calls[0]?.[0]).toMatchObject([{ shownAttempt: 0 }]);
});

it("checking a cleanup again says that its preview has changed", async () => {
  const unclear = cleanup(preview().digest, { status: "unknown", canEnterAgain: false });
  const { context, screen } = await renderWrapUp(unclear);
  await using _ = screen;
  context.actions.checkAgain.mockResolvedValue({
    status: "cleanup_changed",
    preview: preview({ digest: "next-digest" }),
  });
  await userEvent.click(button(screen, "Check again").element());
  expect(text(screen, "This changed, so nothing was sent again.").element()).toBeVisible();
});
