import type { BridgeContexts } from "@t3tools/yoyo-link/bridge";
import type { BridgeGroups } from "@t3tools/yoyo-link/groups";
import { MODEL_LAYERS, type ModelLayer } from "@t3tools/yoyo-link/models";

import type { YoyoModule } from "../shell/modules";

/** `sessionId` null means the session that the page shows first. */
export interface ReviewTarget {
  readonly module: "review";
  readonly checkoutId: string;
  readonly threadId: string | null;
  readonly sessionId: string | null;
}

export interface RetryTarget {
  readonly module: "retry";
  readonly checkoutId: string;
  readonly threadId: string;
}

/** The scope of one layer: neither, the thread, or both. Global and project share one read. */
export interface ModelsTarget {
  readonly module: "models";
  readonly checkoutId: string;
  readonly threadId: string | null;
  readonly taskId: string | null;
}

/** What one read of a module is about. The handles belong to one bridge instance. */
export type ModuleTarget = ReviewTarget | RetryTarget | ModelsTarget;

export const isSameTarget = (left: ModuleTarget, right: ModuleTarget): boolean =>
  JSON.stringify(Object.entries(left).toSorted()) ===
  JSON.stringify(Object.entries(right).toSorted());

/** A conversation of this machine, as T3 lists it. */
export interface LocalThread {
  readonly threadId: string;
  readonly title: string;
  /** The folder in which it works. */
  readonly folder: string | null;
  /** Milliseconds since the epoch. */
  readonly usedAt: number;
  readonly isArchived: boolean;
  /** It has an active or queued run. */
  readonly isWorking: boolean;
}

export interface TargetProject {
  readonly repositoryId: string;
  readonly checkoutId: string;
  /** The repository. */
  readonly name: string;
  /** The folder, only if the repository is listed with more than one. */
  readonly folder: string | null;
  /** Newest first, without archived ones and without the candidates of a retry. */
  readonly conversations: ReadonlyArray<LocalThread>;
}

/** An active project group whose lead is the shown conversation. */
export interface TargetGroup {
  readonly repositoryId: string;
  readonly groupId: string;
  /** Its line of work, else its branch, else its ID. */
  readonly name: string;
  readonly leadThreadId: string;
  /** Its unfinished tasks. */
  readonly tasks: ReadonlyArray<{ readonly taskId: string; readonly title: string }>;
}

/** What the user has chosen last in this window. */
export type TargetChoice =
  | { readonly threadId: string }
  /** Only a project, without a conversation. */
  | { readonly checkoutId: string };

export interface ShownPlace {
  readonly project: TargetProject;
  readonly conversation: LocalThread | null;
  readonly group: TargetGroup | null;
  /** A task of `group`. A Worker's conversation leads to its own one. */
  readonly taskId: string | null;
  /** The conversation of the URL is not here any more, so another one is shown. */
  readonly isGone: boolean;
}

/** The projects that the bridge knows, the most recently used first. */
export const targetProjects = (
  contexts: BridgeContexts,
  threads: ReadonlyArray<LocalThread>,
): ReadonlyArray<TargetProject> => {
  const threadsById = new Map(threads.map((thread) => [thread.threadId, thread]));
  return contexts.repositories
    .filter(({ status }) => status === "ok")
    .flatMap(({ repositoryId, name, checkouts }) => {
      const listed = checkouts.flatMap((checkout) => {
        const known = checkout.threads.flatMap((id) => threadsById.get(id) ?? []);
        const own = known.filter((thread) => !isRetryCandidate(thread));
        return known.length > 0 && own.length === 0 ? [] : [{ checkout, own }];
      });
      return listed.map(({ checkout, own }) => ({
        repositoryId,
        checkoutId: checkout.checkoutId,
        name,
        folder: listed.length > 1 ? checkout.name : null,
        conversations: own
          .filter(({ isArchived }) => !isArchived)
          .toSorted((left, right) => right.usedAt - left.usedAt),
      }));
    })
    .toSorted((left, right) => projectUsedAt(right) - projectUsedAt(left));
};

/** By checkout ID, with those that this bridge instance has listed before. */
export type CheckoutKeys = ReadonlyMap<string, string>;

const listedNames = ({ repositories }: BridgeContexts) =>
  repositories.flatMap(({ name, checkouts }) =>
    checkouts.map((checkout) => ({
      id: checkout.checkoutId,
      names: JSON.stringify([name, checkout.name]),
    })),
  );

/** The names that have meant more than one checkout, after one more listing. None is forgotten. */
export const nextSharedNames = (
  before: ReadonlySet<string>,
  keys: CheckoutKeys,
  contexts: BridgeContexts,
): ReadonlySet<string> => {
  const shared = new Set(before);
  const owners = new Map([...keys].map(([id, names]) => [names, id]));
  for (const { id, names } of listedNames(contexts)) {
    if ((owners.get(names) ?? id) !== id) shared.add(names);
    owners.set(names, id);
  }
  return shared;
};

/**
 * The keys after one more listing of the same bridge instance. The next instance gives every
 * checkout a new ID, so a key is made of names, but only if they have never meant another checkout.
 * A key never changes, whatever is listed later.
 */
export const nextCheckoutKeys = (
  keys: CheckoutKeys,
  contexts: BridgeContexts,
  /** Also those from the instances before. */
  shared = nextSharedNames(new Set(), keys, contexts),
): CheckoutKeys => {
  const added = listedNames(contexts)
    .filter(({ id }) => !keys.has(id))
    .map(({ id, names }) => [id, shared.has(names) ? id : names] as const);
  return added.length === 0 ? keys : new Map([...keys, ...added]);
};

/** Every candidate of a retry works in its own folder below this one. */
const RETRY_WORKTREES = "t3-retry-worktrees";
const isRetryCandidate = ({ folder }: LocalThread) =>
  folder !== null && folder.split(/[\\/]/).includes(RETRY_WORKTREES);

/** A number also without a conversation, because two infinite ones have no difference. */
const projectUsedAt = ({ conversations }: TargetProject) => conversations[0]?.usedAt ?? -1;

interface Conversation {
  readonly project: TargetProject;
  readonly conversation: LocalThread;
}

const conversationOf = (
  projects: ReadonlyArray<TargetProject>,
  threadId: string,
): Conversation | null => {
  for (const project of projects) {
    const conversation = project.conversations.find((thread) => thread.threadId === threadId);
    if (conversation !== undefined) return { project, conversation };
  }
  return null;
};

const newestConversation = (projects: ReadonlyArray<TargetProject>): Conversation | null =>
  projects
    .flatMap((project) => project.conversations.map((conversation) => ({ project, conversation })))
    .reduce<Conversation | null>(
      (newest, next) =>
        newest !== null && newest.conversation.usedAt >= next.conversation.usedAt ? newest : next,
      null,
    );

const activeGroups = (groups: BridgeGroups | null) =>
  (groups?.groups ?? []).filter(({ status }) => status === "active");

/** Which project and conversation the three modules show. Null without any project. */
export const shownPlace = (given: {
  readonly projects: ReadonlyArray<TargetProject>;
  /** Null while the groups are not readable. Then nobody is a lead or a Worker. */
  readonly groups: BridgeGroups | null;
  readonly threadTitle: (threadId: string) => string | null;
  /** From the URL. */
  readonly wanted: { readonly thread: string | null; readonly task: string | null };
  readonly last: TargetChoice | null;
}): ShownPlace | null => {
  const { projects, threadTitle, wanted, last } = given;
  const groups = activeGroups(given.groups);

  /** The conversation of a thread. That of a Worker is the one of its lead, with its task. */
  const placeOf = (threadId: string) => {
    for (const group of groups) {
      const task = group.tasks.find(({ workerThreadId }) => workerThreadId === threadId);
      if (task === undefined || group.leadThreadId === null) continue;
      const lead = conversationOf(projects, group.leadThreadId);
      if (lead !== null) return { ...lead, ownTask: task.taskId };
    }
    const own = conversationOf(projects, threadId);
    return own === null ? null : { ...own, ownTask: null };
  };
  const lastPlace = () => {
    if (last === null) return null;
    if ("threadId" in last) return placeOf(last.threadId);
    const project = projects.find(({ checkoutId }) => checkoutId === last.checkoutId);
    return project === undefined ? null : { project, conversation: null, ownTask: null };
  };
  const firstPlace = () => {
    const newest = newestConversation(projects);
    if (newest !== null) return placeOf(newest.conversation.threadId);
    const [project] = projects;
    return project === undefined ? null : { project, conversation: null, ownTask: null };
  };

  const named = wanted.thread === null ? null : placeOf(wanted.thread);
  const place = named ?? lastPlace() ?? firstPlace();
  if (place === null) return null;
  const { project, conversation, ownTask } = place;
  const led = groups.filter(
    ({ repositoryId, leadThreadId }) =>
      conversation !== null &&
      repositoryId === project.repositoryId &&
      leadThreadId === conversation.threadId,
  );
  const [record] = led;
  const isGone = wanted.thread !== null && named === null;
  if (conversation === null || record === undefined || led.length > 1) {
    return { project, conversation, group: null, taskId: null, isGone };
  }
  const tasks = record.tasks
    .filter(({ finished }) => !finished)
    .map(({ taskId, workerThreadId }) => ({
      taskId,
      title: (workerThreadId === null ? null : threadTitle(workerThreadId)) ?? taskId,
    }));
  const isOpen = (taskId: string | null) => tasks.some((task) => task.taskId === taskId);
  const onlyTask = tasks.length === 1 ? (tasks[0]?.taskId ?? null) : null;
  return {
    project,
    conversation,
    group: {
      repositoryId: record.repositoryId,
      groupId: record.groupId,
      name: record.stream || record.branch || record.groupId,
      leadThreadId: conversation.threadId,
      tasks,
    },
    taskId: isOpen(wanted.task) ? wanted.task : isOpen(ownTask) ? ownTask : onlyTask,
    isGone,
  };
};

/** The layers that can be shown for a place, from the outermost to the innermost. */
export const availableLayers = ({ conversation, group }: ShownPlace): ReadonlyArray<ModelLayer> =>
  MODEL_LAYERS.filter((layer) => {
    if (layer === "thread") return conversation !== null;
    return layer !== "task" || (group !== null && group.tasks.length > 0);
  });

/** The read, and so also the target of a write, for one layer. */
export const modelsTarget = (place: ShownPlace, layer: ModelLayer): ModelsTarget => {
  const isInner = layer === "thread" || layer === "task";
  return {
    module: "models",
    checkoutId: place.project.checkoutId,
    threadId: isInner ? (place.conversation?.threadId ?? null) : null,
    taskId: layer === "task" ? place.taskId : null,
  };
};

/** The layer that `part` names, if it is available, else the innermost one. */
export const shownLayer = (place: ShownPlace, part: string | null): ModelLayer => {
  // Without a chosen task there is nothing to show for its layer.
  const shown = availableLayers(place).filter((layer) => layer !== "task" || place.taskId !== null);
  return shown.find((layer) => layer === part) ?? shown.at(-1) ?? "project";
};

/**
 * What a module reads for a place. The first one is the module itself. The model page of a retry
 * also reads the models of its project. Nothing for the hub and the groups, and nothing for a retry
 * without a conversation.
 */
export const wantedTargets = (given: {
  readonly module: YoyoModule;
  readonly place: ShownPlace;
  /** `ModulePlace.part`. */
  readonly part: string | null;
}): ReadonlyArray<ModuleTarget> => {
  const { module, place, part } = given;
  const { checkoutId } = place.project;
  const threadId = place.conversation?.threadId ?? null;
  switch (module) {
    case "review":
      return [{ module, checkoutId, threadId, sessionId: reviewPart(part).sessionId }];
    case "retry":
      if (threadId === null) return [];
      // The models give the choice and the names of the candidates.
      return [{ module, checkoutId, threadId }, modelsTarget(place, "project")];
    case "models":
      return [modelsTarget(place, shownLayer(place, part))];
    default:
      return [];
  }
};

/**
 * A part of the review: `page:sessionId`, where the page `session` is the start. Without an ID it
 * is about the session that is shown first.
 */
export const reviewPart = (
  part: string | null,
): { readonly page: string | null; readonly sessionId: string | null } => {
  const [page = "", ...id] = (part ?? "").split(":");
  return { page: page === "session" ? null : page || null, sessionId: id.join(":") || null };
};

/** The place of a task when its page was made. */
export interface TaskPlace {
  readonly repositoryId: string;
  readonly groupId: string;
  readonly leadThreadId: string;
  readonly taskId: string;
}

/** Whether the same active group still has this lead and this task. */
export const isTaskInPlace = (groups: BridgeGroups, task: TaskPlace): boolean =>
  activeGroups(groups).some(
    (group) =>
      group.repositoryId === task.repositoryId &&
      group.groupId === task.groupId &&
      group.leadThreadId === task.leadThreadId &&
      group.tasks.some(({ taskId, finished }) => taskId === task.taskId && !finished),
  );
