import type {
  BridgeGroups,
  GroupTask,
  ProjectGroup,
  SettlePreview,
} from "@t3tools/yoyo-link/groups";
import type { BridgeHub, HubItem, HubRequest } from "@t3tools/yoyo-link/hub";

import type { YoyoGroupsSummary, YoyoHubSummary } from "../connection/model";
import { deliveryKey, type Delivery, type DeliveryPhase } from "../delivery/delivery";

export function item(overrides: Partial<HubItem> = {}): HubItem {
  return {
    repository: "checkout-web",
    project: "Checkout",
    groupId: "checkout",
    branch: "main",
    stream: "billing",
    link: null,
    label: "#12",
    version: "12:1",
    rev: 1,
    state: "open",
    kind: "decision",
    summary: "Which rollout should we use?",
    options: ["Canary", "Full rollout"],
    recommendation: null,
    links: [],
    strict: false,
    listed: true,
    interaction: { mode: "answer", reason: null },
    pendingReply: null,
    createdAt: 1800000000,
    ...overrides,
  };
}

export function request(overrides: Partial<HubRequest> = {}): HubRequest {
  return {
    label: "#21",
    version: "21:1",
    state: "choosing",
    outcome: null,
    prompt: "Which project should take this?",
    offers: [],
    target: null,
    link: null,
    line: "Review checkout",
    continuation: null,
    ...overrides,
  };
}

export function hubData(overrides: Partial<BridgeHub> = {}): BridgeHub {
  return {
    registration: { status: "active", threadId: "hub-thread", link: null, epoch: "0-1" },
    active: null,
    bus: [],
    queue: [],
    claimed: [],
    info: [],
    requests: [],
    today: [],
    historyComplete: true,
    groupDecisions: [],
    problems: [],
    ...overrides,
  };
}

export function hub(data = hubData(), overrides: Partial<YoyoHubSummary> = {}): YoyoHubSummary {
  return {
    status: "ok",
    complete: true,
    registration: data.registration.status,
    data,
    ...overrides,
  };
}

export function task(taskId: string, overrides: Partial<GroupTask> = {}): GroupTask {
  return {
    taskId,
    workerThreadId: null,
    phase: "implement",
    state: "running",
    reason: { code: "worker_active", text: "The worker is active." },
    steps: [
      { name: "plan", state: "done" },
      { name: "implement", state: "current" },
      { name: "review", state: "open" },
      { name: "deliver", state: "open" },
    ],
    branch: null,
    commit: null,
    runId: null,
    pr: { url: null, state: "unknown" },
    finished: false,
    settle: { available: false, reason: "task_unfinished" },
    ...overrides,
  };
}

export function group(overrides: Partial<ProjectGroup> = {}): ProjectGroup {
  return {
    repositoryId: "checkout-repo",
    repository: "checkout-web",
    groupId: "checkout",
    project: "Checkout",
    branch: "main",
    stream: "billing",
    status: "active",
    leadThreadId: "checkout-lead",
    link: null,
    decisions: [],
    tasks: [],
    ...overrides,
  };
}

export function groups(data: Partial<BridgeGroups> = {}): YoyoGroupsSummary {
  return { status: "ok", complete: true, data: { groups: [], focus: null, problems: [], ...data } };
}

export function preview(overrides: Partial<SettlePreview> = {}): SettlePreview {
  return {
    digest: "preview-digest",
    headSha: "abc123",
    workerThreadId: "checkout-worker",
    integration: { proof: "ancestor" },
    changes: [],
    worktrees: [],
    simulators: [],
    buildOutputs: [],
    ...overrides,
  };
}

export function answerDelivery(question: HubItem, phase: DeliveryPhase): Delivery {
  return {
    key: deliveryKey.answer(question),
    kind: "answer",
    about: { item: question.version },
    attempt: 2,
    threadId: "hub-thread",
    text: "Canary",
    phase,
  };
}
