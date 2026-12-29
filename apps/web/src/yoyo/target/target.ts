import type { BridgeContexts } from "@t3tools/yoyo-link/bridge";
import type { BridgeGroups } from "@t3tools/yoyo-link/groups";
import type { ModelLayer } from "@t3tools/yoyo-link/models";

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
  _contexts: BridgeContexts,
  _threads: ReadonlyArray<LocalThread>,
): ReadonlyArray<TargetProject> => [];

/** Which project and conversation the three modules show. Null without any project. */
export const shownPlace = (_given: {
  readonly projects: ReadonlyArray<TargetProject>;
  /** Null while the groups are not readable. Then nobody is a lead or a Worker. */
  readonly groups: BridgeGroups | null;
  readonly threadTitle: (threadId: string) => string | null;
  /** From the URL. */
  readonly wanted: { readonly thread: string | null; readonly task: string | null };
  readonly last: TargetChoice | null;
}): ShownPlace | null => null;

/** The layers that can be shown for a place, from the outermost to the innermost. */
export const availableLayers = (_place: ShownPlace): ReadonlyArray<ModelLayer> => [];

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
export const shownLayer = (_place: ShownPlace, _part: string | null): ModelLayer => "project";

/**
 * What a module reads for a place. The first one is the module itself. The model page of a retry
 * also reads the models of its project. Nothing for the hub and the groups, and nothing for a retry
 * without a conversation.
 */
export const wantedTargets = (_given: {
  readonly module: YoyoModule;
  readonly place: ShownPlace;
  /** `ModulePlace.part`. */
  readonly part: string | null;
}): ReadonlyArray<ModuleTarget> => [];

/** The place of a task when its page was made. */
export interface TaskPlace {
  readonly repositoryId: string;
  readonly groupId: string;
  readonly leadThreadId: string;
  readonly taskId: string;
}

/** Whether the same active group still has this lead and this task. */
export const isTaskInPlace = (_groups: BridgeGroups, _task: TaskPlace): boolean => false;
