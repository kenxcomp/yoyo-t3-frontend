import type { ContextProject, ContextThread, YoyoContexts } from "@t3tools/yoyo-link/companion";

import { CONTROL_LINE_LIMIT_BYTES } from "./controlSocket.ts";

/** `context.register` refuses the whole request if a project has a longer text or a blank one. */
const PROJECT_TEXT_LIMIT = 500;
const CONTROL_CHARACTERS = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu;

const acceptedProject = (project: ContextProject): ReadonlyArray<ContextProject> => {
  if (Array.from(project.workspaceRoot).length > PROJECT_TEXT_LIMIT) return [];
  const title = Array.from(project.title.replace(CONTROL_CHARACTERS, " ").trim())
    .slice(0, PROJECT_TEXT_LIMIT)
    .join("");
  return [
    {
      id: project.id,
      title: title === "" ? project.id : title,
      workspaceRoot: project.workspaceRoot,
      archivedAt: project.archivedAt,
      deletedAt: project.deletedAt,
    },
  ];
};

const encode = (
  projects: ReadonlyArray<ContextProject>,
  threads: ReadonlyArray<ContextThread>,
): string =>
  JSON.stringify({
    op: "context.register",
    version: 1,
    projectPages: [{ requestedCursor: null, page: { projects, nextCursor: null } }],
    threads,
  });

/** How many rows must leave at the front so that `excess` bytes disappear. */
const rowsToDrop = (rows: ReadonlyArray<unknown>, excess: number) => {
  let left = excess;
  let count = 0;
  while (left > 0 && count < rows.length) {
    // Each row but the last one also takes its comma along.
    const comma = count < rows.length - 1 ? 1 : 0;
    left -= Buffer.byteLength(JSON.stringify(rows[count])) + comma;
    count += 1;
  }
  return count;
};

/**
 * The line of one `context.register`. The lists go from least to most recently used, so the oldest
 * threads leave first when it is too long, and then the oldest projects.
 */
export const contextRegisterLine = (
  contexts: YoyoContexts,
): {
  readonly line: string;
  /** The IDs of the threads that have left. */
  readonly dropped: ReadonlyArray<string>;
} => {
  let projects = contexts.projects.flatMap(acceptedProject);
  let threads = contexts.threads.map(({ threadId, projectId, checkout }) => ({
    threadId,
    projectId,
    checkout,
  }));
  const excess = () => Buffer.byteLength(encode(projects, threads)) - CONTROL_LINE_LIMIT_BYTES;
  const count = rowsToDrop(threads, excess());
  const dropped = threads.slice(0, count).map(({ threadId }) => threadId);
  threads = threads.slice(count);
  projects = projects.slice(rowsToDrop(projects, excess()));
  return { line: encode(projects, threads), dropped };
};
