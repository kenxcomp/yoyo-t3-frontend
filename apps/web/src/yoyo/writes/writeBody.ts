import { type BridgeRequest, bridgeBody } from "../connection/bridgeConnection";
import type { WriteModule, WriteRequest } from "./write";

const PATHS: Record<WriteModule, BridgeRequest["path"]> = {
  review: "/v1/audit/action",
  retry: "/v1/retry/action",
  models: "/v1/models/action",
};
export const actionPath = (module: WriteModule): BridgeRequest["path"] => PATHS[module];

const targetOf = (request: WriteRequest): object => {
  switch (request.module) {
    case "review": {
      const { threadId, threadScope, change } = request;
      const session = "session" in change ? { session: change.session } : {};
      return { checkoutId: request.target.checkoutId, threadId, threadScope, ...session };
    }
    case "retry":
      return { checkoutId: request.target.checkoutId, threadId: request.target.threadId };
    case "models": {
      const { checkoutId, threadId, taskId } = request.target;
      return { checkoutId, threadId, threadScope: request.threadScope, taskId };
    }
  }
};

/** The one body of a write. A repeat must send exactly the same one. */
export const writeBody = (request: WriteRequest, operationId: string, expected: string): string => {
  const { change } = request;
  const confirmation =
    change.action === "adopt.confirm" ? { confirmation: change.prepared.confirmation.id } : {};
  return bridgeBody(request.instanceId, {
    operationId,
    action: change.action,
    target: targetOf(request),
    expected,
    params: change.params,
    ...confirmation,
  });
};
