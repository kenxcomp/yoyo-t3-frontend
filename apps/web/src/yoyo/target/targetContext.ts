import type { BridgeAudit } from "@t3tools/yoyo-link/audit";
import type { RetryFile } from "@t3tools/yoyo-link/retry";

import type { FactsState, YoyoConnectionView } from "../connection/model";
import type { ModuleContext } from "../modulePlace";
import type { PlanEnd } from "../retry/planOpen";
import type { PlanOutcome, RetryPlan, StartRequest, StartResult } from "../retry/planRetry";
import type { LocalRound } from "../retry/retryView";
import type {
  AdoptionLook,
  AdoptionRequest,
  OpenWrite,
  WriteModule,
  WriteOutcome,
  WriteRequest,
} from "../writes/write";
import type { RetryTarget, ReviewTarget, ShownPlace, TargetChoice, TargetProject } from "./target";

export interface FilesRequest {
  readonly target: RetryTarget;
  readonly sessionId: string;
  readonly candidateId: string;
}

export interface CandidateFiles {
  readonly files: ReadonlyArray<RetryFile>;
  readonly isComplete: boolean;
}

export interface TargetActions {
  /** Shows another project or conversation, with the module's start page. */
  readonly choose: (choice: TargetChoice) => void;
  readonly write: (request: WriteRequest) => Promise<WriteOutcome>;
  readonly lookAtWrite: (module: WriteModule) => Promise<WriteOutcome>;
  readonly prepareAdoption: (request: AdoptionRequest) => Promise<AdoptionLook>;
  readonly planRetry: (plan: RetryPlan) => Promise<PlanOutcome>;
  /** Looks for the outcome of the open plan of this conversation again. Ends with the look. */
  readonly lookAtPlan: (threadId: string) => Promise<void>;
  readonly startRetry: (request: StartRequest) => Promise<StartResult>;
  /** The uses of the standing rules from an offset on. Null without a readable answer. */
  readonly loadUses: (target: ReviewTarget, offset: number) => Promise<BridgeAudit["usage"] | null>;
  /** Null without a readable answer. */
  readonly loadFiles: (request: FilesRequest) => Promise<CandidateFiles | null>;
}

/** What review, retry and models get beside the data of the bridge. */
export interface TargetContext {
  readonly projects: ReadonlyArray<TargetProject>;
  /** Null without any project. */
  readonly shown: ShownPlace | null;
  /** The facts of the shown conversation. `pending` also without a conversation. */
  readonly facts: FactsState;
  readonly writes: ReadonlyMap<WriteModule, OpenWrite>;
  /** Conversations with a plan of a retry whose outcome is not known. */
  readonly openPlans: ReadonlySet<string>;
  /** Those of them whose look has ended without an answer. */
  readonly unansweredPlans: ReadonlySet<string>;
  /** How the last plan of a conversation has been settled in this window. */
  readonly settledPlans: ReadonlyMap<string, PlanEnd>;
  /** T3's own copy of the shown conversation, by run ID. */
  readonly localRounds: ReadonlyMap<string, LocalRound>;
  readonly targetActions: TargetActions;
}

export interface TargetModuleProps extends ModuleContext, TargetContext {
  readonly view: YoyoConnectionView;
}
