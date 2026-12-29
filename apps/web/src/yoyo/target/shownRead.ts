import type { TargetReads, YoyoConnectionView } from "../connection/model";
import type { ModulePlace } from "../modulePlace";
import type { WriteModule } from "../writes/write";
import { isSameTarget, type ShownPlace, wantedTargets } from "./target";

/**
 * The read of a module for exactly the shown place. Null while there is none, so the data of one
 * conversation is never shown, and never written to, under the name of another one.
 */
export const shownRead = <Module extends WriteModule>(
  module: Module,
  view: YoyoConnectionView,
  shown: ShownPlace,
  { part }: Pick<ModulePlace, "part">,
): TargetReads[Module] | null => {
  const [wanted] = wantedTargets({ module, place: shown, part });
  const read = view.targets[module];
  return read !== null && wanted !== undefined && isSameTarget(read.target, wanted) ? read : null;
};

/** The place of a page inside a module. It changes only when the user goes somewhere. */
export const placeKey = (
  { part, task }: Pick<ModulePlace, "part" | "task">,
  shown: ShownPlace | null,
): string => {
  const project = shown === null ? null : [shown.project.name, shown.project.folder];
  return JSON.stringify([shown?.conversation?.threadId ?? project, task, part]);
};
