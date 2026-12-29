import { COMPANION_LIMITS, type YoyoContexts } from "@t3tools/yoyo-link/companion";

import { jsonBytes, oldestRowsOver } from "./jsonSize";

const messageBytes = (contexts: YoyoContexts) => jsonBytes({ type: "contexts", contexts });

/** The companion closes the socket for a longer message, so the oldest rows stay behind. */
export const fitContexts = ({ projects, threads }: YoyoContexts): YoyoContexts => {
  const excess = messageBytes({ projects, threads }) - COMPANION_LIMITS.contextsMessageBytes;
  const keptThreads = threads.slice(oldestRowsOver(threads, excess));
  const rest =
    messageBytes({ projects, threads: keptThreads }) - COMPANION_LIMITS.contextsMessageBytes;
  return { projects: projects.slice(oldestRowsOver(projects, rest)), threads: keptThreads };
};
