import type { HubAnswer, HubItem } from "@t3tools/yoyo-link/hub";

import type {
  CleanupLook,
  CleanupTask,
  Delivery,
  PrepareResult,
  Submission,
  SubmitResult,
} from "./delivery/delivery";
import type { ConfirmedCleanup } from "./groups/wrapUp";
import type { YoyoModule } from "./shell/modules";

/** Where the page is inside a module. Handles of the bridge never enter the URL. */
export interface ModulePlace {
  /** The version of a hub item. */
  readonly item: string | null;
  /** The view that starts a new request. */
  readonly request: boolean;
  /** A `groupId`. */
  readonly group: string | null;
  readonly task: string | null;
  /** The wrap-up, of `task` alone if one is named. */
  readonly wrap: boolean;
  /** T3's ID of the conversation that review, retry and models are about. */
  readonly thread: string | null;
  /** A page or a layer inside these three modules, see `modulePlaceSearch.ts`. */
  readonly part: string | null;
}

export const MODULE_START: ModulePlace = {
  item: null,
  request: false,
  group: null,
  task: null,
  wrap: false,
  thread: null,
  part: null,
};

export type ConversationTarget =
  /** A thread ID, or a T3 link as the bridge gives it. */
  | { readonly thread: string }
  /** The conversation that the bridge names for an item or a request, by version. */
  | { readonly item: string }
  | { readonly request: string }
  | { readonly hub: true };

export interface ModuleActions {
  /** Every jump is a new history entry. Fields that are left out are empty. */
  readonly go: (view: YoyoModule, place?: Partial<ModulePlace>) => void;
  /** Opens nothing and says so if this T3 does not know the conversation. */
  readonly openConversation: (target: ConversationTarget) => void;
  /** Reads the shown module again. */
  readonly refresh: () => void;
  readonly prepareAnswer: (item: HubItem, answer: HubAnswer) => Promise<PrepareResult>;
  readonly submit: (submission: Submission) => Promise<SubmitResult>;
  readonly checkAgain: (key: string) => Promise<SubmitResult>;
  readonly lookAgain: (key: string) => void;
  readonly lookAtCleanup: (task: CleanupTask) => Promise<CleanupLook>;
  readonly startCleanup: (
    confirmed: ReadonlyArray<ConfirmedCleanup>,
    onResult: (task: CleanupTask, result: SubmitResult) => void,
  ) => Promise<void>;
}

/** What all modules get beside the data of the bridge. */
export interface ModuleContext {
  readonly place: ModulePlace;
  readonly deliveries: ReadonlyMap<string, Delivery>;
  /** The hub's conversation has an active or queued run. */
  readonly hubWorking: boolean;
  /** The title of a thread of this machine. */
  readonly threadTitle: (threadId: string) => string | null;
  /** The name of a repository by its handle, for a record that can't be read. */
  readonly repositoryName: (repositoryId: string) => string | null;
  readonly actions: ModuleActions;
}
