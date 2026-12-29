import type { SettlePreview } from "@t3tools/yoyo-link/groups";
import { msg, type Msg, T, useGT, useMessages } from "gt-react";

import { UNKNOWN } from "./groupsCopy";

interface Thing {
  readonly key: string;
  readonly kind: string | Msg | null;
  readonly name: string | null;
  /** Null if this thing has no branch, and an empty text if its branch is not known. */
  readonly branch: string | null;
  readonly removable: boolean;
}

const SIMULATOR = msg("Simulator");
const BUILD_OUTPUT = msg("Build output");

const thingsOf = (preview: SettlePreview): ReadonlyArray<Thing> => [
  ...preview.worktrees.map(({ path, branch, removable }) => ({
    key: `folder ${path}`,
    kind: null,
    name: path,
    branch: branch ?? "",
    removable,
  })),
  ...preview.simulators.map(({ name, removable }, index) => ({
    key: `simulator ${index}`,
    kind: SIMULATOR,
    name,
    branch: null,
    removable,
  })),
  ...preview.buildOutputs.map(({ name, removable }, index) => ({
    key: `build ${index}`,
    kind: BUILD_OUTPUT,
    name,
    branch: null,
    removable,
  })),
];

/** Everything that the preview of one task names. */
export function RemovedThings(props: { readonly name: string; readonly preview: SettlePreview }) {
  const things = thingsOf(props.preview);
  const removed = things.filter(({ removable }) => removable);
  const kept = things.filter(({ removable }) => !removable);
  if (things.length === 0) return null;
  return (
    <section aria-label={props.name} data-yoyo="removed">
      <b>{props.name}</b>
      {removed.length === 0 ? null : (
        <>
          <p>
            <T context="Yoyo page: heading above the files that a cleanup deletes">Removed</T>
          </p>
          <Things things={removed} />
        </>
      )}
      {kept.length === 0 ? null : (
        <>
          <p>
            <T context="Yoyo page: heading above the files that a cleanup does not delete">Kept</T>
          </p>
          <Things things={kept} />
        </>
      )}
    </section>
  );
}

function Things({ things }: { readonly things: ReadonlyArray<Thing> }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <ul>
      {things.map(({ key, kind, name, branch }) => (
        <li key={key}>
          {kind === null ? null : <span>{m(kind)}</span>}
          <code>{name ?? m(UNKNOWN)}</code>
          {branch === null ? null : branch === "" ? (
            <span>{gt`no known branch`}</span>
          ) : (
            <code>{branch}</code>
          )}
        </li>
      ))}
    </ul>
  );
}
