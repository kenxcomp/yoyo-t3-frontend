import {
  type CheckoutNames,
  type CompanionMessage,
  type ContextThread,
  isCheckoutNames,
} from "@t3tools/yoyo-link/companion";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- only this one gives a name in the case that the disk has, as Git does.
import * as NodeFSP from "node:fs/promises";

import { entryAt, readOwnFile } from "./files.ts";

type RegisteredPlaces = Extract<CompanionMessage, { readonly type: "registered" }>["places"];

const GIT_FILE_BYTES = 64 * 1024;
const GIT_DIRECTORY = "gitdir: ";
const BRANCH = "ref: refs/heads/";
/** In a repository with another format of its references, `HEAD` names no branch. */
const NO_BRANCH = ".invalid";
/** The bridge has run Git for the same folders just now, so a few reads at a time are quick. */
const FOLDERS_AT_ONCE = 8;

class FolderUnreadable extends Schema.TaggedError<FolderUnreadable>()("FolderUnreadable", {
  cause: Schema.Defect(),
}) {}

const readText = (path: string) => readOwnFile(path, { maxBytes: GIT_FILE_BYTES });

const nameOnDisk = (path: string) =>
  Effect.tryPromise({
    try: () => NodeFSP.realpath(path),
    catch: (cause) => new FolderUnreadable({ cause }),
  });

/** The nearest folder above that has a `.git`. Null outside a checkout. */
const findTop = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  for (let top = folder; ; top = path.dirname(top)) {
    const entry = yield* entryAt(path.join(top, ".git"));
    if (entry !== null) return { top, type: entry.type };
    if (path.dirname(top) === top) return null;
  }
});

/** The names under which the bridge lists the checkout of a folder. Null if it has none. */
const checkoutNames = Effect.fnUntraced(function* (folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* findTop(yield* fileSystem.realPath(folder));
  if (found === null) return null;
  const { top, type } = found;
  let own = path.join(top, ".git");
  if (type === "File") {
    const pointer = yield* readText(own);
    if (pointer?.startsWith(GIT_DIRECTORY) !== true) return null;
    own = path.resolve(top, pointer.slice(GIT_DIRECTORY.length).replace(/\n$/u, ""));
  } else if (type !== "Directory") return null;
  const head = (yield* readText(path.join(own, "HEAD")))?.trim();
  if (head === undefined) return null;
  // Only the directory of a linked worktree names another one, which all of them share.
  const shared = (yield* readText(path.join(own, "commondir")))?.trim() ?? ".";
  const common = yield* fileSystem.realPath(path.resolve(own, shared));
  const branch = head.startsWith(BRANCH) ? head.slice(BRANCH.length) : null;
  const names: CheckoutNames = {
    repository: path.basename(path.basename(common) === ".git" ? path.dirname(common) : common),
    checkout: path.basename(yield* nameOnDisk(top)),
    branch: branch === NO_BRANCH ? null : branch,
  };
  return isCheckoutNames(names) ? names : null;
});

/**
 * In which checkout each conversation works. The page can't find it out, because a folder can be a
 * link or lie anywhere below its checkout. A conversation without an answer is left out.
 */
export const checkoutPlaces = Effect.fn("CheckoutPlace.ofThreads")(function* (
  threads: ReadonlyArray<ContextThread>,
): Effect.fn.Return<RegisteredPlaces, never, FileSystem.FileSystem | Path.Path> {
  const byFolder = new Map<string, Array<string>>();
  for (const { threadId, checkout } of threads) {
    byFolder.set(checkout, [...(byFolder.get(checkout) ?? []), threadId]);
  }
  const places = yield* Effect.forEach(
    byFolder,
    ([folder, threadIds]) =>
      checkoutNames(folder).pipe(
        Effect.option,
        Effect.map((names) => {
          const known = Option.getOrNull(names);
          return known === null ? [] : [{ ...known, threads: threadIds }];
        }),
      ),
    { concurrency: FOLDERS_AT_ONCE },
  );
  return places.flat();
});
