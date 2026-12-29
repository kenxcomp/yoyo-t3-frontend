import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { userEvent } from "vite-plus/test/browser";

import { render, type Screen } from "../../../test/render";
import { readHubModule } from "../connection/moduleRoutes";
import { deliveryKey } from "../delivery/delivery";
import { bridgeWithPages, nextPath, page } from "../testkit/bridgePages";
import { answerDelivery, hub, hubData, item, request } from "../testkit/fixtures";
import { continuationCases, gates, offer, phases } from "../testkit/hubCases";
import { moduleContext, turnOnHub } from "../testkit/moduleContext";
import { HubModule } from "./HubModule";

const button = (screen: Screen, name: string) => screen.getByRole("button", { name, exact: true });
const textbox = (screen: Screen, name: string) =>
  screen.getByRole("textbox", { name, exact: true });
const heading = (screen: Screen, name: string) =>
  screen.getByRole("heading", { level: 1, name, exact: true });
const text = (screen: Screen, value: string) => screen.getByText(value, { exact: true });
const radio = (screen: Screen, name: string) => screen.getByRole("radio", { name, exact: true });
const question = item({ summary: "Which rollout should we use?\nTraffic is highest on Friday." });
const openHub = hub(hubData({ active: question }));
const conversationDecision = {
  repository: "warehouse",
  groupId: "inventory",
  taskId: "Refresh stock",
  decisionId: "stock",
  options: ["Refresh overnight"],
  recommendation: "Refresh overnight.",
  link: "t3-thread://v2/env-this-mac/warehouse-lead",
};

it("YH-03 presents the open question and its answer controls", async () => {
  await using screen = await render(
    <HubModule {...moduleContext()} hub={openHub} turnOnHub={turnOnHub} />,
  );
  expect(heading(screen, "Which rollout should we use?").element()).toBeVisible();
  expect(text(screen, "Traffic is highest on Friday.").element()).toBeVisible();
  expect(
    screen.getByRole("radiogroup", { name: "Possible answers", exact: true }).element(),
  ).toBeVisible();
  expect(radio(screen, "Canary").element()).toBeVisible();
  expect(textbox(screen, "Your answer").element()).toHaveAttribute("placeholder", "Or just say it");
  expect(button(screen, "Reply").element()).toBeDisabled();
});

it("YH-03 prepares a strict answer before the separate confirm click", async () => {
  const strict = item({ strict: true });
  const context = moduleContext();
  const preview = {
    item: strict,
    answer: { option: 2 },
    text: "Confirm the full rollout.",
    confirmationId: "rollout-confirmation",
  };
  context.actions.prepareAnswer.mockResolvedValue({ status: "prepared", preview });
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ active: strict }))} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(radio(screen, "Full rollout").element());
  await userEvent.click(button(screen, "Reply").element());
  expect(context.actions.prepareAnswer).toHaveBeenCalledExactlyOnceWith(strict, { option: 2 });
  expect(context.actions.submit).not.toHaveBeenCalled();
  expect(text(screen, "Full rollout").element()).toBeVisible();
  expect(button(screen, "Back").element()).toBeVisible();
  await userEvent.click(button(screen, "Confirm").element());
  expect(context.actions.submit).toHaveBeenCalledExactlyOnceWith({
    kind: "answer",
    item: strict,
    answer: { option: 2 },
    confirmed: preview,
    shownAttempt: 0,
  });
});

it("YH-03 gives a chat-only item a conversation instead of an answer form", async () => {
  const chat = item({ interaction: { mode: "chat", reason: "human_blocker" } });
  const context = moduleContext();
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ active: chat }))} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(button(screen, "Open conversation").element());
  expect(context.actions.openConversation).toHaveBeenCalledExactlyOnceWith({ item: chat.version });
  expect(textbox(screen, "Your answer").elements()).toHaveLength(0);
  expect(screen.getByRole("radio").elements()).toHaveLength(0);
  expect(button(screen, "Reply").elements()).toHaveLength(0);
});

it.each([
  { status: "ok", registration: "active", title: "Nothing needs you", action: "Send" },
  { status: "ok", registration: "retired", title: "The hub is closed", action: "Turn on the hub" },
  {
    status: "damaged",
    registration: "never",
    title: "The hub can't be read right now.",
    action: "Try again",
  },
] as const)(
  "YH-03 shows the $registration hub with status $status",
  async ({ status, registration, title, action }) => {
    const context = moduleContext();
    const data = hubData({
      registration: { status: registration, threadId: null, link: null, epoch: null },
      groupDecisions: registration === "active" ? [] : [conversationDecision],
    });
    await using screen = await render(
      <HubModule
        {...context}
        hub={hub(data, { status, complete: status === "ok" })}
        turnOnHub={turnOnHub}
      />,
    );
    expect(heading(screen, title).element()).toBeVisible();
    expect(button(screen, action).element()).toBeVisible();
    if (status === "damaged") {
      expect(heading(screen, "Nothing needs you").elements()).toHaveLength(0);
      expect(text(screen, "Waiting in conversations").element()).toBeVisible();
      await userEvent.click(button(screen, "Try again").element());
      expect(context.actions.refresh).toHaveBeenCalledOnce();
    }
  },
);

it("YH-03 keeps a question available on a partial read", async () => {
  await using screen = await render(
    <HubModule
      {...moduleContext()}
      hub={{ ...openHub, status: "partial" }}
      turnOnHub={turnOnHub}
    />,
  );
  expect(heading(screen, "Which rollout should we use?").element()).toBeVisible();
  expect(text(screen, "Some projects couldn't be read.").element()).toBeVisible();
  expect(textbox(screen, "Your answer").element()).toBeVisible();
});

it("YH-04 clears the selected option when a new revision arrives", async () => {
  const context = moduleContext();
  const revised = item({ version: "12:2", label: "#12 r2", rev: 2 });
  await using screen = await render(<HubModule {...context} hub={openHub} turnOnHub={turnOnHub} />);
  await userEvent.click(radio(screen, "Full rollout").element());
  expect(radio(screen, "Full rollout").element()).toBeChecked();
  await screen.rerender(
    <HubModule {...context} hub={hub(hubData({ active: revised }))} turnOnHub={turnOnHub} />,
  );
  expect(radio(screen, "Full rollout").element()).not.toBeChecked();
  expect(button(screen, "Reply").element()).toBeDisabled();
});

it("YH-04 retains typed text and explains that it was not used when the revision changes", async () => {
  const context = moduleContext();
  const revised = item({ version: "12:2", label: "#12 r2", rev: 2 });
  await using screen = await render(<HubModule {...context} hub={openHub} turnOnHub={turnOnHub} />);
  await userEvent.fill(textbox(screen, "Your answer").element(), "Wait until Monday.");
  await screen.rerender(
    <HubModule {...context} hub={hub(hubData({ active: revised }))} turnOnHub={turnOnHub} />,
  );
  expect(textbox(screen, "Your answer").element()).toHaveValue("Wait until Monday.");
  expect(text(screen, "This question changed. Your answer wasn't used.").element()).toBeVisible();
  expect(context.actions.submit).not.toHaveBeenCalled();
});

it.each(continuationCases)(
  "YH-05 submits only the parameters for $name",
  async ({ followup, fields, action, params }) => {
    const context = moduleContext();
    await using screen = await render(
      <HubModule {...context} hub={hub(hubData({ requests: [followup] }))} turnOnHub={turnOnHub} />,
    );
    if (followup.continuation === "choose") {
      expect(button(screen, "Checkout").element()).toBeVisible();
    }
    if (followup.outcome === "ambiguous" || followup.continuation === "resume") {
      expect(textbox(screen, "Another branch").elements()).toHaveLength(0);
      expect(button(screen, "Use this branch").elements()).toHaveLength(0);
    }
    for (const [label, value] of fields) {
      await userEvent.fill(textbox(screen, label).element(), value);
    }
    await userEvent.click(button(screen, action).element());
    expect(context.actions.submit).toHaveBeenCalledExactlyOnceWith({
      kind: "continue",
      request: followup,
      params,
      shownAttempt: 0,
    });
  },
);

it.each([null, "unknown"] as const)(
  "YH-05 a %s continuation only opens the request conversation",
  async (continuation) => {
    const context = moduleContext();
    const followup = request({ continuation, offers: [offer] });
    await using screen = await render(
      <HubModule {...context} hub={hub(hubData({ requests: [followup] }))} turnOnHub={turnOnHub} />,
    );
    await userEvent.click(button(screen, "Open conversation").element());
    expect(context.actions.openConversation).toHaveBeenCalledExactlyOnceWith({
      request: followup.version,
    });
    for (const action of ["Checkout", "Use this branch", "Continue"]) {
      expect(button(screen, action).elements()).toHaveLength(0);
    }
    for (const field of ["Branch", "Another branch", "Line of work (optional)"]) {
      expect(textbox(screen, field).elements()).toHaveLength(0);
    }
    expect(context.actions.submit).not.toHaveBeenCalled();
  },
);

it.each([
  { registration: "never", status: "missing" },
  { registration: "retired", status: "ok" },
  { registration: "never", status: "damaged" },
] as const)(
  "YH-06 opens every decision's own conversation with status $status",
  async ({ status, registration }) => {
    const context = moduleContext();
    const other = {
      ...conversationDecision,
      taskId: "Reprice stock",
      decisionId: "pricing",
      link: "t3-thread://v2/env-this-mac/pricing-lead",
    };
    const data = hubData({
      registration: { status: registration, threadId: null, link: null, epoch: null },
      groupDecisions: [conversationDecision, other],
    });
    await using screen = await render(
      <HubModule
        {...context}
        hub={hub(data, { status, complete: status !== "damaged" })}
        turnOnHub={turnOnHub}
      />,
    );
    expect(text(screen, "Waiting in conversations").element()).toBeVisible();
    expect(text(screen, "Refresh stock").element()).toBeVisible();
    expect(text(screen, "Reprice stock").element()).toBeVisible();
    const conversations = button(screen, "Open conversation").elements();
    expect(conversations).toHaveLength(2);
    for (const conversation of conversations) {
      await userEvent.click(conversation);
    }
    expect(context.actions.openConversation.mock.calls).toEqual([
      [{ thread: conversationDecision.link }],
      [{ thread: other.link }],
    ]);
    expect(screen.getByRole("radio").elements()).toHaveLength(0);
    expect(textbox(screen, "Your answer").elements()).toHaveLength(0);
    expect(
      screen.getByRole("button", { name: /^(Reply|Answer|Confirm|Go and answer)$/ }).elements(),
    ).toHaveLength(0);
  },
);

it.effect.each([
  {
    name: "reads the decision on the second page",
    replies: [
      page("current", hubData(), "next+/="),
      page("current", hubData({ queue: [question] })),
    ],
    paths: ["/v1/hub", nextPath],
  },
  {
    name: "starts again after a page revision changes",
    replies: [
      page(
        "old",
        hubData({ queue: [item({ version: "20:1", summary: "Stale question" })] }),
        "next+/=",
      ),
      page("changed"),
      page("current", hubData(), "next+/="),
      page("current", hubData({ queue: [question] })),
    ],
    paths: ["/v1/hub", nextPath, "/v1/hub", nextPath],
  },
])("YH-07 $name", (row) =>
  Effect.gen(function* () {
    const { bridge, paths } = bridgeWithPages(...row.replies);
    const read = yield* readHubModule(bridge);
    expect(paths).toEqual(row.paths);
    expect(read.complete).toBe(true);
    yield* Effect.promise(async () => {
      await using screen = await render(
        <HubModule {...moduleContext()} hub={read} turnOnHub={turnOnHub} />,
      );
      expect(heading(screen, "Which rollout should we use?").element()).toBeVisible();
      expect(text(screen, "Stale question").elements()).toHaveLength(0);
    });
  }),
);

it.effect("YH-07 an incomplete read is never quiet", () =>
  Effect.gen(function* () {
    const { bridge, paths } = bridgeWithPages(page("current", hubData(), "next+/="), {
      ...page("current"),
      status: "error",
      data: null,
    });
    const read = yield* readHubModule(bridge);
    expect(paths).toEqual(["/v1/hub", nextPath]);
    expect(read.complete).toBe(false);
    yield* Effect.promise(async () => {
      await using screen = await render(
        <HubModule {...moduleContext()} hub={read} turnOnHub={turnOnHub} />,
      );
      expect(heading(screen, "Nothing needs you").elements()).toHaveLength(0);
      expect(heading(screen, "This list is incomplete.").element()).toBeVisible();
      expect(button(screen, "Try again").element()).toBeVisible();
    });
  }),
);

it.each(gates)("YH-03 explains the %s gate", async (gate, sentence) => {
  const context = moduleContext();
  const active = item({ strict: gate === "hub_working" });
  context.actions.submit.mockResolvedValue({ status: "blocked", gate });
  context.actions.prepareAnswer.mockResolvedValue({ status: "blocked", gate });
  await using screen = await render(
    <HubModule {...context} hub={hub(hubData({ active }))} turnOnHub={turnOnHub} />,
  );
  await userEvent.click(radio(screen, "Canary").element());
  await userEvent.click(button(screen, "Reply").element());
  expect(text(screen, sentence).element()).toBeVisible();
});

it.each(
  phases.map(([phase, sentence, ...actions]) => ({
    status: phase.status,
    phase,
    sentence,
    actions,
  })),
)(
  "YH-03 shows the $status answer and its available actions: $sentence",
  async ({ phase, sentence, actions }) => {
    const context = moduleContext();
    const active =
      phase.status === "waiting" && phase.passedOn
        ? { ...question, pendingReply: { replyId: "answer-1" } }
        : question;
    const delivery = answerDelivery(active, phase);
    await using screen = await render(
      <HubModule {...context} hub={openHub} turnOnHub={turnOnHub} />,
    );
    await screen.rerender(
      <HubModule
        {...context}
        deliveries={new Map([[delivery.key, delivery]])}
        hub={hub(hubData({ active }))}
        turnOnHub={turnOnHub}
      />,
    );
    expect(text(screen, sentence).element()).toBeVisible();
    if (phase.status === "refused_now") expect(text(screen, phase.message).element()).toBeVisible();
    for (const action of actions) expect(button(screen, action).element()).toBeVisible();
  },
);

it.each([
  { phase: { status: "recorded" }, sentence: "Answer to #12 recorded" },
  {
    phase: { status: "outdated", reason: "closed" },
    sentence: "This question was closed elsewhere.",
  },
] as const)("YH-03 announces an answer that ends as $phase.status", async ({ phase, sentence }) => {
  const context = moduleContext();
  const delivery = answerDelivery(question, phase);
  const next = item({ version: "13:1", label: "#13", summary: "Should we ship today?" });
  await using screen = await render(<HubModule {...context} hub={openHub} turnOnHub={turnOnHub} />);
  await screen.rerender(
    <HubModule
      {...context}
      deliveries={new Map([[delivery.key, delivery]])}
      hub={hub(
        hubData({
          active: next,
          today: [
            {
              label: question.label,
              kind: "item",
              reason: phase.status === "recorded" ? "applied" : "withdrawn",
              endedAt: question.createdAt + 60,
              summary: question.summary,
              link: null,
            },
          ],
        }),
      )}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, sentence).element()).toBeVisible();
  expect(heading(screen, next.summary).element()).toBeVisible();
});

it("YH-03 shows when the hub was asked to show an item", async () => {
  const key = deliveryKey.showItem(question);
  const delivery = {
    ...answerDelivery(question, { status: "show_ended" }),
    key,
    kind: "show",
  } as const;
  await using screen = await render(
    <HubModule
      {...moduleContext({ deliveries: new Map([[key, delivery]]) })}
      hub={openHub}
      turnOnHub={turnOnHub}
    />,
  );
  expect(
    text(screen, "The hub was asked to show it. Check its conversation.").element(),
  ).toBeVisible();
});

it.each([
  {
    phase: { status: "not_recorded", reason: "run_ended" },
    sentence: "The hub didn't record this choice. Its conversation says why.",
    action: "Choose again",
  },
  {
    phase: { status: "no_longer_listed" },
    sentence: "This request is no longer listed.",
    action: "Open conversation",
  },
] as const)(
  "YH-05 shows when a request choice is $phase.status",
  async ({ phase, sentence, action }) => {
    const followup = request({ continuation: "resume", prompt: null });
    const key = deliveryKey.continue(followup);
    const context = moduleContext();
    await using screen = await render(
      <HubModule {...context} hub={hub(hubData({ requests: [followup] }))} turnOnHub={turnOnHub} />,
    );
    await userEvent.click(button(screen, "Continue").element());
    const delivery = {
      ...answerDelivery(question, phase),
      key,
      kind: "continue",
      about: { request: followup.version },
    } as const;
    const requests = phase.status === "no_longer_listed" ? [] : [followup];
    await screen.rerender(
      <HubModule
        {...context}
        deliveries={new Map([[key, delivery]])}
        hub={hub(hubData({ requests }))}
        turnOnHub={turnOnHub}
      />,
    );
    expect(text(screen, sentence).element()).toBeVisible();
    if (phase.status === "not_recorded") expect(button(screen, action).element()).toBeVisible();
  },
);

it("YH-03 a new request is reported as sent", async () => {
  const context = moduleContext();
  const quiet = hub();
  await using screen = await render(<HubModule {...context} hub={quiet} turnOnHub={turnOnHub} />);
  await userEvent.fill(textbox(screen, "New request").element(), "Review the billing flow.");
  await userEvent.click(button(screen, "Send").element());
  const submission = context.actions.submit.mock.calls[0]?.[0];
  expect(submission?.kind).toBe("new-request");
  if (submission?.kind !== "new-request") throw new Error("Expected a new request.");
  const key = deliveryKey.newRequest(submission.id);
  const delivery = {
    ...answerDelivery(question, { status: "sent" }),
    key,
    kind: "new-request",
    about: { newRequest: submission.id },
    attempt: 1,
    text: submission.text,
  } as const;
  await screen.rerender(
    <HubModule
      {...context}
      deliveries={new Map([[key, delivery]])}
      hub={quiet}
      turnOnHub={turnOnHub}
    />,
  );
  expect(text(screen, "Sent. The hub's conversation has the details.").element()).toBeVisible();
});
