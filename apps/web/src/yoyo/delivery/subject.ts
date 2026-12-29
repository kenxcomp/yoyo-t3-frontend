import type { ProjectGroup, GroupTask } from "@t3tools/yoyo-link/groups";
import type { BridgeHub, HubRequest } from "@t3tools/yoyo-link/hub";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { DeliveryAbout, Submission } from "./delivery";

/** What a logical key says. After a reload nothing else is known of a message. */
export interface Subject {
  readonly kind: Submission["kind"];
  readonly about: DeliveryAbout;
}

const Key = Schema.Union([
  Schema.Tuple([Schema.Literals(["answer", "show-item"]), Schema.String, Schema.Number]),
  Schema.Tuple([Schema.Literals(["show-request", "continue", "new-request"]), Schema.String]),
  Schema.Tuple([Schema.Literal("retry"), Schema.String, Schema.String]),
  Schema.Tuple([
    Schema.Literal("settle"),
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.String,
  ]),
]);
const decodeKey = Schema.decodeUnknownOption(Schema.fromJsonString(Key));

/** Reads a `deliveryKey` back. Null for a key of a later version. */
export const subjectOf = (key: string): Subject | null => {
  const decoded = Option.getOrNull(decodeKey(key));
  if (decoded === null) return null;
  switch (decoded[0]) {
    case "answer":
      return { kind: "answer", about: { item: decoded[1] } };
    case "show-item":
      return { kind: "show", about: { item: decoded[1] } };
    case "show-request":
      return { kind: "show", about: { request: decoded[1] } };
    case "continue":
      return { kind: "continue", about: { request: decoded[1] } };
    case "new-request":
      return { kind: "new-request", about: { newRequest: decoded[1] } };
    case "settle":
      return { kind: "settle", about: { groupId: decoded[1], taskId: decoded[2] } };
    case "retry":
      return { kind: "retry", about: { retrySession: decoded[2] } };
  }
};

/** The module whose data says what became of a message. */
export const moduleOf = ({ kind }: Pick<Subject, "kind">): "hub" | "groups" | "retry" =>
  kind === "settle" ? "groups" : kind === "retry" ? "retry" : "hub";

/** Two previews of one task have two keys, but the task takes only one message at a time. */
export const taskOf = (key: string): string | null => {
  const about = subjectOf(key)?.about;
  return about !== undefined && "taskId" in about
    ? JSON.stringify([about.groupId, about.taskId])
    : null;
};

/** `12` of `12:1`, `1-12` of `1-12:2`: the number stays when an item or a request changes. */
export const numberOf = (version: string): string => version.slice(0, version.lastIndexOf(":"));

/** How a request was listed at the click. */
export interface ClickedRequest {
  readonly state: HubRequest["state"];
  readonly continuation?: HubRequest["continuation"] | undefined;
}

const asksForChoice = ({ continuation }: Pick<ClickedRequest, "continuation">): boolean =>
  continuation === "choose" || continuation === "branch";

/** The hub waits for something that this page can say. A value of a later bridge is none. */
export const hasNextStep = ({
  state,
  continuation,
}: Pick<HubRequest, "state" | "continuation">): boolean =>
  state !== "unknown" && continuation !== null && continuation !== "unknown";

/** "Continue" has led to the first question, which leaves the version and the state as they were. */
export const hasNewQuestion = (clicked: ClickedRequest, now: HubRequest): boolean =>
  clicked.continuation === "resume" && asksForChoice(now);

/**
 * The hub has taken what was said to a request. Under the same version it can only ask its first
 * question after that. Everything else that is still listed is older than the record.
 */
export const isTakenChoice = (
  recorded: Pick<ClickedRequest, "continuation">,
  request: HubRequest,
): boolean => !hasNewQuestion({ state: "choosing", ...recorded }, request);

/** The hub refuses a queued choice for a request that has changed. */
export const isChoiceForIdleHub = (request: HubRequest): boolean =>
  asksForChoice(request) && !request.version.endsWith(":1");

/** The number of a label: `12` of `#12 r2`. */
export const labelNumber = (label: string): string => label.replace(/^#/, "").split(" ")[0] ?? "";

export const labelOf = (version: string): string => {
  const revision = version.slice(version.lastIndexOf(":") + 1);
  return `#${numberOf(version)}${revision === "1" ? "" : ` r${revision}`}`;
};

export const openItems = (hub: BridgeHub) =>
  hub.active === null ? hub.queue : [hub.active, ...hub.queue];

/** Null also if two groups fit, because nothing can then be concluded. */
export const findTask = (
  groups: ReadonlyArray<ProjectGroup>,
  target: {
    readonly repositoryId?: string;
    readonly groupId: string;
    readonly taskId: string;
  },
): { readonly group: ProjectGroup; readonly task: GroupTask } | null => {
  const found = groups.flatMap((group) =>
    group.groupId === target.groupId &&
    (target.repositoryId === undefined || group.repositoryId === target.repositoryId)
      ? group.tasks.filter((task) => task.taskId === target.taskId).map((task) => ({ group, task }))
      : [],
  );
  return found.length === 1 ? (found[0] ?? null) : null;
};
