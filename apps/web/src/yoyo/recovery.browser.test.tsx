import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render, type Screen } from "../../test/render";
import { type Delivery, deliveryKey, type DeliveryPhase } from "./delivery/delivery";
import { GroupsModule } from "./groups/GroupsModule";
import { HubModule } from "./hub/HubModule";
import { MODULE_START } from "./modulePlace";
import { whatToSay } from "./states/whatToSay";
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
import { moduleContext, noAnswer, turnOnHub } from "./testkit/moduleContext";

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

const newRequest = (phase: DeliveryPhase, overrides: Partial<Delivery> = {}): Delivery => ({
  ...answerDelivery(question, phase),
  key: deliveryKey.newRequest("earlier"),
  kind: "new-request",
  about: { newRequest: "earlier" },
  text: "Earlier request",
  ...overrides,
});
const requestField = (screen: Screen) =>
  screen.getByRole("textbox", { name: "New request", exact: true });

it("another request can be started while the outcome of the last one is unclear", async () => {
  const context = moduleContext({
    deliveries: inMap(newRequest({ status: "unknown", canEnterAgain: false })),
  });
  await using screen = await render(<HubModule {...context} hub={hub()} turnOnHub={turnOnHub} />);
  expect(requestField(screen).query()).toBeNull();
  await userEvent.click(button(screen, "Start another request").element());
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
  await userEvent.fill(requestField(screen).element(), "Another request");
  await userEvent.click(button(screen, "Send").element());
  const sent = context.actions.submit.mock.calls[0]?.[0];
  expect(sent).toMatchObject({ kind: "new-request", text: "Another request", shownAttempt: 0 });
  expect(sent).not.toMatchObject({ id: "earlier" });
});

it("two clicks at once send one new request", async () => {
  const context = moduleContext();
  await using screen = await render(<HubModule {...context} hub={hub()} turnOnHub={turnOnHub} />);
  await userEvent.fill(requestField(screen).element(), "One request");
  const send = button(screen, "Send").element();
  if (!(send instanceof HTMLElement)) throw new Error("Expected a button");
  send.click();
  send.click();
  await expect.poll(() => context.actions.submit.mock.settledResults.length).toBe(1);
  expect(context.actions.submit).toHaveBeenCalledTimes(1);
  const sent = context.actions.submit.mock.calls[0]?.[0];
  if (sent?.kind !== "new-request") throw new Error("Expected a new request");
  // The form follows the request that was sent, so its text can't be sent a second time.
  const taken = newRequest(
    { status: "sent" },
    { key: deliveryKey.newRequest(sent.id), about: { newRequest: sent.id }, text: "One request" },
  );
  await screen.rerender(
    <HubModule {...context} deliveries={inMap(taken)} hub={hub()} turnOnHub={turnOnHub} />,
  );
  expect(requestField(screen).element()).toHaveValue("");
});

it("a text that T3 did not take stays in the form", async () => {
  const context = moduleContext({
    deliveries: inMap(newRequest({ status: "unknown", canEnterAgain: true }, { text: null })),
  });
  await using screen = await render(<HubModule {...context} hub={hub()} turnOnHub={turnOnHub} />);
  await userEvent.fill(requestField(screen).element(), "Second text");
  await userEvent.click(button(screen, "Send").element());
  const kept = newRequest({ status: "sent" }, { text: "First [text](a)", isEarlierText: true });
  await screen.rerender(
    <HubModule {...context} deliveries={inMap(kept)} hub={hub()} turnOnHub={turnOnHub} />,
  );
  expect(text(screen, "First [text](a)").element()).toBeVisible();
  expect(requestField(screen).element()).toHaveValue("Second text");
});

it("the state of an answer to a revised question is not covered by the change", async () => {
  const context = moduleContext();
  const advised = item({ recommendation: "Canary" });
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ active: advised }))} turnOnHub={turnOnHub} />,
  );
  const revised = { ...advised, rev: 2, version: "12:2" };
  await screen.rerender(
    <HubModule
      {...context}
      deliveries={inMap(answerDelivery(revised, { status: "slow" }))}
      hub={hub(hubData({ active: revised }))}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "Not recorded yet.").element()).toBeVisible();
});

it("a cleanup that the bridge no longer offers is still on the wrap-up page", async () => {
  const begun = { ...ready, settle: { available: false, reason: "command_queued" } };
  const context = moduleContext({
    place: wrapPlace,
    deliveries: inMap(cleanup("earlier-digest", { status: "waiting", passedOn: false }, "lead")),
  });
  await using screen = await render(
    <GroupsModule
      {...context}
      groups={groups({ groups: [{ ...project, tasks: [begun] }] })}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "Asked for cleanup").element()).toBeVisible();
  await userEvent.click(button(screen, "Open conversation").element());
  expect(context.actions.openConversation).toHaveBeenCalledExactlyOnceWith({ thread: "lead" });
});

it("the cleanup starts only after every task was checked", async () => {
  const second = { ...ready, taskId: "catalog" };
  const context = moduleContext({ place: wrapPlace });
  const late = Promise.withResolvers<{ status: "ready"; preview: ReturnType<typeof preview> }>();
  context.actions.lookAtCleanup
    .mockResolvedValueOnce({ status: "ready", preview: preview() })
    .mockReturnValueOnce(late.promise);
  await using screen = await render(
    <GroupsModule
      {...context}
      groups={groups({ groups: [{ ...project, tasks: [ready, second] }] })}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "Checking…").element()).toBeVisible();
  expect(button(screen, "Start cleanup").element()).toBeDisabled();
  late.resolve({ status: "ready", preview: preview({ digest: "second-digest" }) });
  await expect.element(button(screen, "Start cleanup")).toBeEnabled();
});

it("the reason of the last check goes away when the cleanup goes on", async () => {
  const { context, screen } = await renderWrapUp(
    cleanup(preview().digest, { status: "unknown", canEnterAgain: false }),
  );
  await using _ = screen;
  context.actions.checkAgain.mockResolvedValue({ status: "cleanup_changed", preview: preview() });
  await userEvent.click(button(screen, "Check again").element());
  const notice = text(screen, "This changed, so nothing was sent again.");
  expect(notice.element()).toBeVisible();
  await screen.rerender(
    <GroupsModule
      {...context}
      deliveries={inMap(cleanup(preview().digest, { status: "cleaning_up" }))}
      groups={groups({ groups: [project] })}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  expect(notice.query()).toBeNull();
  const next = cleanup(preview().digest, { status: "unknown", canEnterAgain: false });
  await screen.rerender(
    <GroupsModule
      {...context}
      deliveries={inMap({ ...next, attempt: 2 })}
      groups={groups({ groups: [project] })}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
  expect(notice.query()).toBeNull();
});

it("a request with an open outcome is named before a later one that was sent", async () => {
  const later = newRequest(
    { status: "sent" },
    { key: deliveryKey.newRequest("later"), about: { newRequest: "later" } },
  );
  const context = moduleContext({
    deliveries: inMap(newRequest({ status: "unknown", canEnterAgain: false }), later),
  });
  await using screen = await render(<HubModule {...context} hub={hub()} turnOnHub={turnOnHub} />);
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
});

const HAS_EARLIER = "A request was already sent. Its text is in the conversation.";
const showRequests = (
  context: ReturnType<typeof moduleContext>,
  ...deliveries: ReadonlyArray<Delivery>
) => <HubModule {...context} deliveries={inMap(...deliveries)} hub={hub()} turnOnHub={turnOnHub} />;

it("a text that is typed again never becomes a second request on its own", async () => {
  const context = moduleContext();
  const open = newRequest({ status: "unknown", canEnterAgain: true }, { text: null });
  await using screen = await render(showRequests(context, open));
  await userEvent.fill(requestField(screen).element(), "Earlier");
  // Another window finds it while the user still types.
  await screen.rerender(showRequests(context, newRequest({ status: "sent" }, { text: null })));
  await userEvent.type(requestField(screen).element(), " request{Enter}");
  expect(requestField(screen).element()).toHaveValue("Earlier request");
  expect(text(screen, HAS_EARLIER).element()).toBeVisible();
  expect(button(screen, "Send").element()).toBeDisabled();
  expect(context.actions.submit).not.toHaveBeenCalled();
  await userEvent.click(button(screen, "Start another request").element());
  await userEvent.click(button(screen, "Send").element());
  const sent = context.actions.submit.mock.calls[0]?.[0];
  expect(sent).toMatchObject({ kind: "new-request", text: "Earlier request", shownAttempt: 0 });
  expect(sent).not.toMatchObject({ id: "earlier" });
});

it("a click that finds the request already recorded keeps the text and says so", async () => {
  const context = moduleContext();
  context.actions.submit.mockResolvedValue({ status: "already" });
  const open = newRequest({ status: "unknown", canEnterAgain: true }, { text: null });
  await using screen = await render(showRequests(context, open));
  await userEvent.fill(requestField(screen).element(), "Typed again");
  await userEvent.click(button(screen, "Send").element());
  await screen.rerender(showRequests(context, newRequest({ status: "sent" }, { text: null })));
  expect(requestField(screen).element()).toHaveValue("Typed again");
  expect(text(screen, HAS_EARLIER).element()).toBeVisible();
  expect(button(screen, "Send").element()).toBeDisabled();
});

it.each<{ phase: DeliveryPhase; more: Partial<Delivery>; notice: string }>([
  { phase: { status: "sending" }, more: {}, notice: "Sending…" },
  { phase: { status: "sent" }, more: { text: null, isEarlierText: true }, notice: HAS_EARLIER },
])("an open request is still named after the page was left: $phase.status", async (open) => {
  const later = newRequest(
    { status: "sent" },
    { key: deliveryKey.newRequest("later"), about: { newRequest: "later" } },
  );
  const context = moduleContext();
  for (const others of [[], [later]]) {
    await using screen = await render(
      showRequests(context, newRequest(open.phase, open.more), ...others),
    );
    expect(text(screen, open.notice).element()).toBeVisible();
  }
});

it("an unclear request stays on the page after the next one was sent", async () => {
  const context = moduleContext();
  const open = newRequest({ status: "unknown", canEnterAgain: false });
  await using screen = await render(showRequests(context, open));
  await userEvent.click(button(screen, "Start another request").element());
  await userEvent.fill(requestField(screen).element(), "Another request");
  await userEvent.click(button(screen, "Send").element());
  const sent = context.actions.submit.mock.calls[0]?.[0];
  if (sent?.kind !== "new-request") throw new Error("Expected a new request");
  const next = newRequest(
    { status: "sent" },
    { key: deliveryKey.newRequest(sent.id), about: { newRequest: sent.id }, text: sent.text },
  );
  await screen.rerender(showRequests(context, open, next));
  expect(requestField(screen).element()).toHaveValue("");
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
  expect(text(screen, "Earlier request").element()).toBeVisible();
  await userEvent.click(button(screen, "Check again").element());
  expect(context.actions.checkAgain).toHaveBeenCalledExactlyOnceWith(open.key);
});

it("a refused request does not speak of a question", async () => {
  const context = moduleContext();
  context.actions.submit.mockResolvedValue({ ...noAnswer, reason: "target_moved" });
  await using screen = await render(showRequests(context));
  await userEvent.fill(requestField(screen).element(), "A request");
  await userEvent.click(button(screen, "Send").element());
  expect(text(screen, "The hub changed. Nothing was sent. Try again.").element()).toBeVisible();
});

it.each<DeliveryPhase>([
  { status: "not_recorded", reason: "run_ended" },
  { status: "not_recorded", reason: "hub_moved" },
  { status: "not_sent" },
  { status: "refused_now", message: "The thread is limited." },
  { status: "unknown", canEnterAgain: true },
])("an answer that the hub has passed on since then takes the form away: %o", async (phase) => {
  const replied = item({ pendingReply: { replyId: "from-the-chat" } });
  await using screen = await render(
    <HubModule
      {...moduleContext({ deliveries: inMap(answerDelivery(replied, phase)) })}
      hub={hub(hubData({ active: replied }))}
      turnOnHub={turnOnHub}
    />,
  );
  expect(
    text(screen, "The hub passed it on. Waiting for the project to accept it.").element(),
  ).toBeVisible();
  expect(button(screen, "Answer again").query()).toBeNull();
  expect(screen.getByRole("textbox").query()).toBeNull();
});

it("a reply from elsewhere is said instead of the reason of the last click", async () => {
  const context = moduleContext();
  context.actions.submit.mockResolvedValue({ status: "blocked", gate: "thread_busy" });
  const show = (active: typeof question) => (
    <HubModule {...context} hub={hub(hubData({ active }))} turnOnHub={turnOnHub} />
  );
  await using screen = await render(show(question));
  await userEvent.type(screen.getByRole("textbox").element(), "Canary{Enter}");
  const busy = text(screen, "This conversation is busy. Try again in a moment. Nothing was sent.");
  await expect.element(busy).toBeVisible();
  await screen.rerender(show(item({ pendingReply: { replyId: "from-the-chat" } })));
  expect(busy.query()).toBeNull();
  expect(
    text(screen, "The hub passed it on. Waiting for the project to accept it.").element(),
  ).toBeVisible();
});

it("a refused check does not hide that the outcome is unclear", async () => {
  const unclear = answerDelivery(question, { status: "unknown", canEnterAgain: false });
  await using screen = await render(
    <HubModule
      {...moduleContext({ deliveries: inMap(unclear) })}
      hub={hub(hubData({ active: question }))}
      turnOnHub={turnOnHub}
    />,
  );
  await userEvent.click(button(screen, "Check again").element());
  await expect
    .element(text(screen, "The local service did not answer. Nothing was sent."))
    .toBeVisible();
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
});

it.each([null, "unknown"] as const)("a lost choice is not offered again for: %s", async (way) => {
  const idle = request({ continuation: way });
  const lost: Delivery = {
    ...answerDelivery(question, { status: "not_recorded", reason: "run_ended" }),
    key: deliveryKey.continue(idle),
    kind: "continue",
    about: { request: idle.version },
  };
  await using screen = await render(
    <HubModule
      {...moduleContext({ deliveries: inMap(lost) })}
      hub={hub(hubData({ requests: [idle] }))}
      turnOnHub={turnOnHub}
    />,
  );
  expect(button(screen, "Choose again").query()).toBeNull();
  expect(button(screen, "Open conversation").element()).toBeVisible();
});

it("a question with a way to answer that this page does not know has no form", async () => {
  const later = item({ interaction: { mode: "unknown", reason: null } });
  await using screen = await render(
    <HubModule {...moduleContext()} hub={hub(hubData({ active: later }))} turnOnHub={turnOnHub} />,
  );
  expect(screen.getByRole("textbox").query()).toBeNull();
  expect(button(screen, "Open conversation").element()).toBeVisible();
});

it("a list with a record that can't be read does not claim that a task is gone", async () => {
  const done = task("done", { finished: true, state: "done" });
  await using screen = await render(
    <GroupsModule
      {...moduleContext({ place: { ...MODULE_START, group: "checkout", task: "hidden" } })}
      groups={{
        ...groups({
          groups: [group({ tasks: [done] })],
          problems: [{ scope: "other-repo", code: "damaged" }],
        }),
        status: "partial",
      }}
      hub={hub()}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "This list is incomplete.").element()).toBeVisible();
  expect(text(screen, "This task is no longer listed.").query()).toBeNull();
});

const PHASES: ReadonlyArray<DeliveryPhase> = [
  { status: "sending" },
  { status: "not_sent" },
  { status: "refused_now", message: "Limited" },
  { status: "unknown", canEnterAgain: true },
  { status: "waiting", passedOn: false },
  { status: "slow" },
  { status: "recorded" },
  { status: "not_recorded", reason: "run_ended" },
  { status: "outdated", reason: "closed" },
  { status: "sent" },
  { status: "show_ended" },
  { status: "cleaning_up" },
  { status: "no_longer_listed" },
];

it("the reason of a click goes away with the offer and hides no message that may have arrived", () => {
  for (const phase of PHASES) {
    const isUnclear = phase.status === "unknown";
    const isNothingSent = phase.status === "not_sent" || phase.status === "refused_now";
    const say = (canSend: boolean) => whatToSay({ phase, canSend, hasProblem: true });
    expect(say(false)).toEqual({ showsProblem: isUnclear, showsPhase: true });
    expect(say(true)).toEqual({ showsProblem: true, showsPhase: !isNothingSent });
  }
});

it("a blocked cleanup still says that an earlier one is unclear", async () => {
  const { context, screen } = await renderWrapUp(
    cleanup(preview().digest, { status: "unknown", canEnterAgain: true }),
  );
  await using _ = screen;
  context.actions.startCleanup.mockImplementation(async (confirmed, report) => {
    for (const { task } of confirmed) report(task, { status: "blocked", gate: "thread_busy" });
  });
  await userEvent.click(button(screen, "Start cleanup").element());
  const busy = "This conversation is busy. Try again in a moment. Nothing was sent.";
  await expect.element(text(screen, busy)).toBeVisible();
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
  expect(text(screen, "Not sent").query()).toBeNull();
});

it("a failed check goes away when the request is found", async () => {
  const context = moduleContext();
  const open = newRequest({ status: "unknown", canEnterAgain: false });
  await using screen = await render(showRequests(context, open));
  await userEvent.click(button(screen, "Check again").element());
  const failed = text(screen, "The local service did not answer. Nothing was sent.");
  await expect.element(failed).toBeVisible();
  await screen.rerender(showRequests(context, newRequest({ status: "sent" })));
  expect(failed.query()).toBeNull();
  expect(text(screen, "Sent. The hub's conversation has the details.").element()).toBeVisible();
});

it("a strict answer whose preview changed still says that the last one is unclear", async () => {
  const strict = item({ strict: true, recommendation: "Canary" });
  const unclear = answerDelivery(strict, { status: "unknown", canEnterAgain: true });
  const context = moduleContext({ deliveries: inMap(unclear) });
  const confirmed = {
    confirmationId: "confirmation",
    item: strict,
    answer: { option: 1 },
    text: "I confirm Canary.",
  };
  context.actions.prepareAnswer.mockResolvedValue({ status: "prepared", preview: confirmed });
  context.actions.submit.mockResolvedValue({
    status: "answer_changed",
    preview: { ...confirmed, text: "I confirm the canary rollout." },
  });
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ active: strict }))} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(button(screen, "Reply").element());
  await userEvent.click(button(screen, "Confirm").element());
  const changed = text(screen, "This question changed. Check it again before you confirm.");
  await expect.element(changed).toBeVisible();
  expect(text(screen, "It isn't clear whether the message arrived.").element()).toBeVisible();
});

it("a refused choice is not spoken of when the request asks for nothing", async () => {
  const idle = request({ continuation: null, state: "sent" });
  const refused: Delivery = {
    ...answerDelivery(question, { status: "not_sent" }),
    key: deliveryKey.continue(idle),
    kind: "continue",
    about: { request: idle.version },
  };
  await using screen = await render(
    <HubModule
      {...moduleContext({ deliveries: inMap(refused) })}
      hub={hub(hubData({ requests: [idle] }))}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "T3 Code refused the message. Nothing was sent.").query()).toBeNull();
  expect(button(screen, "Open conversation").element()).toBeVisible();
});

it.each([
  { sent: "choose", isOffered: false },
  { sent: "resume", isOffered: true },
] as const)(
  "after a recorded $sent, the listed offers can be chosen: $isOffered",
  async ({ sent, isOffered }) => {
    const asking = request({ continuation: "choose", offers: ["Inventory"] });
    const recorded: Delivery = {
      ...answerDelivery(question, { status: "recorded" }),
      key: deliveryKey.continue(asking),
      kind: "continue",
      about: { request: asking.version },
      continuation: sent,
    };
    await using screen = await render(
      <HubModule
        {...moduleContext({ deliveries: inMap(recorded) })}
        hub={hub(hubData({ requests: [asking] }))}
        turnOnHub={turnOnHub}
      />,
    );
    expect(button(screen, "Inventory").query() !== null).toBe(isOffered);
    expect(button(screen, "Open conversation").query() !== null).toBe(!isOffered);
  },
);
