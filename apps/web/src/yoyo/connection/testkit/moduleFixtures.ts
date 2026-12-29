import { BridgeAudit } from "@t3tools/yoyo-link/audit";
import { BridgeModels } from "@t3tools/yoyo-link/models";
import { BridgeRetry } from "@t3tools/yoyo-link/retry";
import * as Schema from "effect/Schema";

import replies from "../../../../../../packages/yoyo-link/src/modules.replies.json";
import { service } from "./fixtures";

export const checkoutId = `${service.instanceId}-checkout`;
export const threadId = "thread-recent";
export const auditFixture = Schema.decodeSync(BridgeAudit)(replies["audit-session"].data);
export const modelsFixture = Schema.decodeSync(BridgeModels)(replies["models-lead"].data);
export const retryFixture = Schema.decodeSync(BridgeRetry)(replies["retry-planned"].data);
export const retryTarget = { module: "retry", checkoutId, threadId } as const;
export const reviewTarget = { module: "review", checkoutId, threadId, sessionId: null } as const;
export const modelsTarget = { module: "models", checkoutId, threadId: null, taskId: null } as const;
