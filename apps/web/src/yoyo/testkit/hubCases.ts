import type { HubContinuation, HubRequest } from "@t3tools/yoyo-link/hub";

import type { DeliveryPhase } from "../delivery/delivery";
import type { ClosedGate } from "../delivery/threads";
import { request } from "./fixtures";

export const offer = "[Checkout](t3-thread://v2/env-this-mac/checkout-lead)";
export const continuationCases: ReadonlyArray<{
  name: string;
  followup: HubRequest;
  fields: ReadonlyArray<readonly [string, string]>;
  action: string;
  params: HubContinuation;
}> = [
  {
    name: "an ambiguous offer",
    followup: request({
      continuation: "choose",
      outcome: "ambiguous",
      offers: [offer, "Inventory"],
    }),
    fields: [],
    action: "Inventory",
    params: { choose: 2 },
  },
  {
    name: "a custom branch instead of an offer",
    followup: request({ continuation: "choose", offers: [offer] }),
    fields: [["Another branch", "release/v2"]],
    action: "Use this branch",
    params: { branch: "release/v2" },
  },
  {
    name: "a branch with an optional line of work",
    followup: request({ continuation: "branch" }),
    fields: [
      ["Branch", "release/v2"],
      ["Line of work (optional)", "billing"],
    ],
    action: "Use this branch",
    params: { branch: "release/v2", stream: "billing" },
  },
  {
    name: "a branch without a line of work",
    followup: request({ continuation: "branch" }),
    fields: [["Branch", "release/v2"]],
    action: "Use this branch",
    params: { branch: "release/v2" },
  },
  {
    name: "a resume action",
    followup: request({ continuation: "resume", prompt: null }),
    fields: [],
    action: "Continue",
    params: {},
  },
];

export const gates: ReadonlyArray<readonly [ClosedGate, string]> = [
  ["offline", "T3 Code can't send right now. Nothing was sent."],
  ["thread_unavailable", "This conversation can't receive messages. Nothing was sent."],
  [
    "waiting_for_user",
    "This conversation is waiting for you. Answer there first. Nothing was sent.",
  ],
  ["queue_held", "Stopped messages are waiting in this conversation. Nothing was sent."],
  ["thread_busy", "This conversation is busy. Try again in a moment. Nothing was sent."],
  ["hub_working", "The hub is working. You can confirm as soon as it is free."],
];

export const phases: ReadonlyArray<readonly [DeliveryPhase, string, ...string[]]> = [
  [{ status: "sending" }, "Sending…"],
  [{ status: "not_sent" }, "T3 Code refused the message. Nothing was sent.", "Reply"],
  [{ status: "refused_now", message: "Choose another mode." }, "Nothing was sent.", "Reply"],
  [
    { status: "unknown", canEnterAgain: false },
    "It isn't clear whether the message arrived.",
    "Check again",
    "Open conversation",
  ],
  [
    { status: "waiting", passedOn: false },
    "Sent. Waiting for the hub to record it.",
    "Open conversation",
  ],
  [
    { status: "waiting", passedOn: true },
    "The hub passed it on. Waiting for the project to accept it.",
    "Open conversation",
  ],
  [{ status: "slow" }, "Not recorded yet.", "Look again", "Open conversation"],
  [
    { status: "not_recorded", reason: "run_ended" },
    "The hub didn't record this answer. Its conversation says why.",
    "Open conversation",
    "Ask the hub to show it",
    "Answer again",
  ],
  [
    { status: "not_recorded", reason: "hub_moved" },
    "The hub moved to another conversation before it recorded this answer.",
    "Answer again",
  ],
];
