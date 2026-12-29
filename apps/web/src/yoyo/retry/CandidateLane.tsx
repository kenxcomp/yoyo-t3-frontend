import type { RetryCandidate, RetrySession } from "@t3tools/yoyo-link/retry";
import { T, useGT, Var } from "gt-react";

import type { TargetModuleProps } from "../target/targetContext";
import { DotGlyph } from "../ui/DotGlyph";
import type { DotGlyphKind } from "../ui/dots";
import { candidateName } from "./retryView";

const GLYPHS: Record<RetryCandidate["status"], DotGlyphKind> = {
  pending: "idle",
  running: "run",
  completed: "done",
  failed: "hold",
  cancelled: "off",
  unknown: "off",
};

/** The name of a result. It is only a letter while the session is hidden. */
export function useCandidateName(
  session: RetrySession,
  { view, shown }: Pick<TargetModuleProps, "view" | "shown">,
) {
  const gt = useGT();
  const read = view.targets.models;
  // The labels of another project would be wrong, and the bridge's own name is always right.
  const catalog =
    read !== null && read.target.checkoutId === shown?.project.checkoutId
      ? (read.data?.catalog ?? [])
      : [];
  return (candidate: RetryCandidate): string => {
    const name = candidateName(session, candidate, catalog);
    return "option" in name ? gt`Option ${{ letter: name.option }}` : name.model;
  };
}

export function CandidateGlyph(props: {
  readonly status: RetryCandidate["status"];
  readonly isChosen?: boolean;
}) {
  const { status } = props;
  const tone = props.isChosen === true ? "ink" : "soft";
  return <DotGlyph kind={GLYPHS[status]} tone={status === "running" ? "ink" : tone} />;
}

export function CandidateState({ status }: Pick<RetryCandidate, "status">) {
  switch (status) {
    case "pending":
      return <T context="a model that has not started">Waiting</T>;
    case "running":
      return <T context="a model that works">Running</T>;
    case "completed":
      return <T context="a model that has finished">Done</T>;
    case "failed":
      return <T context="a model without a result">Failed</T>;
    case "cancelled":
      return <T context="a model that was stopped">Cancelled</T>;
    default:
      return null;
  }
}

export function Elapsed({ ms }: { readonly ms: number | null }) {
  if (ms === null) return null;
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? (
    <T context="how long a model has worked">Under 1 min</T>
  ) : (
    <T context="how long a model has worked">
      <Var>{minutes}</Var> min
    </T>
  );
}
