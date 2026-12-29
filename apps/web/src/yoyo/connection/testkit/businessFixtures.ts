import type { GroupTask, ProjectGroup, SettlePreview } from "@t3tools/yoyo-link/groups";
import type { BridgeHub, HubItem, HubRequest } from "@t3tools/yoyo-link/hub";

export const itemOf = (number = 12, rev = 1, extra: Partial<HubItem> = {}): HubItem => ({
  repository: "sample",
  project: "Sample",
  groupId: "group",
  branch: "main",
  stream: "",
  link: "https://example.test/original",
  label: rev === 1 ? `#${number}` : `#${number} r${rev}`,
  version: `${number}:${rev}`,
  rev,
  state: "open",
  kind: "decision",
  summary: "Choose the release schedule",
  options: ["Keep it", "Move it"],
  recommendation: null,
  links: [],
  strict: false,
  listed: true,
  interaction: { mode: "answer", reason: null },
  pendingReply: null,
  createdAt: 1_799_999_999,
  ...extra,
});

export const requestOf = (number = 13, extra: Partial<HubRequest> = {}): HubRequest => ({
  label: `#${number}`,
  version: `${number}:1`,
  state: "choosing",
  outcome: null,
  prompt: "Review the onboarding flow",
  offers: ["Sample", "Other"],
  target: null,
  link: null,
  line: "Review the onboarding flow",
  continuation: "choose",
  ...extra,
});

export const hubOf = (item = itemOf()): BridgeHub => ({
  registration: { status: "active", threadId: "hub-original", epoch: "0-1", link: null },
  active: item,
  bus: [],
  queue: [],
  claimed: [],
  info: [],
  requests: [],
  today: [],
  historyComplete: true,
  groupDecisions: [],
  problems: [],
});

export const taskOf = (taskId: string, extra: Partial<GroupTask> = {}): GroupTask => ({
  taskId,
  workerThreadId: `worker-${taskId}`,
  phase: "deliver",
  state: "done",
  reason: { code: "finished", text: "Finished" },
  steps: [],
  branch: "topic",
  commit: "a".repeat(40),
  runId: null,
  pr: { url: null, state: "integrated" },
  finished: true,
  settle: { available: true, reason: null },
  ...extra,
});

export const groupOf = (id: string, ...tasks: GroupTask[]): ProjectGroup => ({
  repositoryId: "sample-repository",
  repository: "sample",
  groupId: id,
  project: "Sample",
  branch: "main",
  stream: "",
  status: "active",
  leadThreadId: `lead-${id}`,
  link: `lead-${id}`,
  decisions: [],
  tasks,
});

export const previewOf = (task: GroupTask, digest = "b".repeat(64)): SettlePreview => ({
  digest,
  headSha: task.commit ?? "a".repeat(40),
  workerThreadId: task.workerThreadId,
  integration: { proof: "ancestor" },
  changes: [],
  worktrees: [
    {
      path: "/sample/child",
      branch: "topic",
      head: task.commit,
      class: "valid",
      removable: true,
      disposition: null,
      changes: [],
    },
  ],
  simulators: [],
  buildOutputs: [],
});
