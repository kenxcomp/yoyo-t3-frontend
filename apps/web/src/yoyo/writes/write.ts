import type { RuleScope } from "@t3tools/yoyo-link/audit";
import type { DesignMode, ModelLayer, ModelRoute, RoleValues } from "@t3tools/yoyo-link/models";
import type {
  AdoptionStep,
  BridgeAdoptionPreparation,
  BridgeRetry,
} from "@t3tools/yoyo-link/retry";
import type * as Schema from "effect/Schema";

import type { ModelsTarget, RetryTarget, ReviewTarget, TaskPlace } from "../target/target";

export type WriteModule = "review" | "retry" | "models";

interface Shown<Target> {
  /** The bridge instance and the read whose data is on the screen at the click. */
  readonly instanceId: string;
  readonly target: Target;
}

export interface SeenDecision {
  readonly id: string;
  readonly digest: string;
}

export interface ReviewWrite extends Shown<ReviewTarget> {
  readonly module: "review";
  /** The conversation that gives the right to change something, and its scope in the bridge. */
  readonly threadId: string;
  readonly threadScope: string;
  /** The revision of the category for `confirm`, else `rules.digest`. */
  readonly expected: string;
  readonly change:
    | {
        readonly action: "confirm";
        /** The handle of the session. */
        readonly session: string;
        readonly params: {
          readonly category: string;
          readonly decisions: ReadonlyArray<SeenDecision>;
        };
      }
    | {
        readonly action: "rule.create";
        readonly session: string;
        readonly params: {
          readonly category: string;
          readonly scope: RuleScope;
          readonly decisions: ReadonlyArray<SeenDecision>;
        };
      }
    | {
        readonly action: "rule.move";
        readonly params: {
          readonly category: string;
          readonly from: RuleScope;
          readonly to: RuleScope;
        };
      }
    | {
        readonly action: "rule.revoke";
        readonly params: { readonly category: string; readonly scope: RuleScope };
      };
}

export interface AdoptionParams {
  readonly kind: AdoptionStep;
  readonly sessionId: string;
  /** Both only for `adopt`. */
  readonly winnerId?: string;
  readonly keepOthers?: boolean;
}

/** The steps that merge files into the code of the conversation. */
export const changesCode = (kind: AdoptionStep): boolean => kind === "adopt" || kind === "resume";

export interface RetryWrite extends Shown<RetryTarget> {
  readonly module: "retry";
  readonly change:
    | ((
        | {
            readonly action: "snapshot.create";
            readonly params: {
              readonly anchor: { readonly type: "run"; readonly runId: string };
              readonly label: string;
            };
          }
        | {
            readonly action: "snapshot.rename";
            readonly params: { readonly snapshotId: string; readonly label: string };
          }
        | {
            readonly action: "snapshot.delete";
            readonly params: { readonly snapshotId: string };
          }
        | {
            readonly action: "combo.save";
            readonly params: { readonly name: string; readonly routes: ReadonlyArray<ModelRoute> };
          }
        | { readonly action: "combo.delete"; readonly params: { readonly name: string } }
        | {
            readonly action: "session.close";
            readonly params: {
              readonly sessionId: string;
              readonly outcome: "selected" | "all_rejected" | "cancelled";
              readonly winnerId: string | null;
            };
          }
      ) & {
        /** The rendered data. A newer revision is used if the part that is acted on is the same. */
        readonly seen: BridgeRetry;
      })
    | {
        readonly action: "adopt.confirm";
        readonly params: AdoptionParams;
        /** The preparation that is on the screen. */
        readonly prepared: BridgeAdoptionPreparation;
      };
}

export interface DesignChange {
  /** Null uses the inherited value again. */
  readonly mode: DesignMode | null;
  readonly prompt: string | null;
}

export interface ModelsWrite extends Shown<ModelsTarget> {
  readonly module: "models";
  /** Of the read. Null for a target without a thread. */
  readonly threadScope: string | null;
  /** The shown conversation. Its role is read again before a write without a thread. */
  readonly conversation: string | null;
  /** Read again before a write to the task layer. Null for every other layer. */
  readonly task: TaskPlace | null;
  /** `revision` of the models, for `uiDesign.save` the one of the policy. */
  readonly expected: string;
  readonly change:
    | {
        readonly action: "save";
        readonly params: {
          readonly scope: ModelLayer;
          /** The full layer. A missing role is inherited. */
          readonly roles: RoleValues;
          readonly uiDesign?: DesignChange & { readonly expected: string };
        };
      }
    | {
        readonly action: "preset.save";
        readonly params: { readonly name: string; readonly roles: RoleValues };
      }
    | { readonly action: "preset.delete"; readonly params: { readonly name: string } }
    | {
        readonly action: "uiDesign.save";
        readonly params: { readonly scope: ModelLayer } & DesignChange;
      };
}

export type WriteRequest = ReviewWrite | RetryWrite | ModelsWrite;

/** How one click has ended. The module was read again before every one but the last five. */
export type WriteOutcome =
  /** `result` is that of the operation. A partly saved change is also `done`. */
  | { readonly status: "done"; readonly result: Schema.Json }
  /** Something else was saved in between. Nothing was written. */
  | { readonly status: "changed" }
  /** The conversation is a Dispatcher. `link` is a T3 link or a thread ID of its lead. */
  | { readonly status: "dispatcher"; readonly link: string | null }
  | { readonly status: "refused"; /** The owner's own words. */ readonly reason: string | null }
  /** The confirmation of an adoption was used or is too old. */
  | { readonly status: "unconfirmed" }
  /** Busy or closing. Nothing was written. */
  | { readonly status: "not_now" }
  | {
      readonly status: "failed";
      readonly reason: "owner_failed" | "interrupted";
      readonly result: Schema.Json;
      /** Names of what is left in the repository. */
      readonly leftovers: ReadonlyArray<string>;
    }
  /** An adoption has stopped in the middle. The session says how it goes on. */
  | { readonly status: "open" }
  /** After a lost answer. The bridge has no record of this change. */
  | { readonly status: "no_record" }
  /** Nobody can say. No other write of the module starts until `lookAgain` knows. */
  | { readonly status: "unknown" }
  /** Another write of this module is running. Nothing was sent. */
  | { readonly status: "busy" }
  /** The page is of an older bridge instance or of another target. Nothing was sent. */
  | { readonly status: "reload" }
  /** T3 has no models or rounds for the bridge now. Nothing was sent. */
  | { readonly status: "facts" }
  /** Nothing proves in which folder the conversation works now. Nothing was sent. */
  | { readonly status: "unplaced" };

/** The write of a module that has not ended for the page. */
export interface OpenWrite {
  readonly action: WriteRequest["change"]["action"] | "session.plan";
  /**
   * `sending` includes the read after the write. `checking` looks for a lost answer. `pending` is
   * the bridge's own word. `unknown` waits for the user.
   */
  readonly phase: "sending" | "checking" | "pending" | "unknown";
}

export interface AdoptionRequest extends Shown<RetryTarget> {
  readonly params: AdoptionParams;
}

export type AdoptionLook =
  | { readonly status: "prepared"; readonly prepared: BridgeAdoptionPreparation }
  | Extract<
      WriteOutcome,
      { readonly status: "changed" | "refused" | "not_now" | "reload" | "unplaced" }
    >;
