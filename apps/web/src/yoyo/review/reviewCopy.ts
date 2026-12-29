import { msg, type Msg } from "gt-react";

/** The owner has only Chinese names. Another key keeps the name of the owner. */
const CATEGORIES = new Map<string, string | Msg>([
  ["cr-4r-known-risk", msg("Accepted known risks")],
  ["cr-4d-scope-adjudication", msg("Scope of the review")],
  ["rule-file-edit-4h", msg("Changes to rule files")],
  ["p1-dispute-or-downgrade", msg("Disputed P1 findings")],
  ["stage-advance-1-to-2", msg("Start of the build stage")],
  ["stage-advance-2-to-3", msg("Start of review and delivery")],
  ["planning-only-approval", msg("Approved plans")],
  ["ui-design-signoff", msg("Interface designs")],
  ["ux-interaction-5a", msg("Interaction choices")],
  ["business-flow-change", msg("Changes to business flows")],
  ["plan-replan-required", msg("New plans")],
  ["step-back-cross-contract", msg("Agreements between modules")],
  ["cr-circuit-breaker-4c", msg("Limit of review rounds")],
  ["product-fork", msg("Product choices")],
  ["p0-defect", msg("Serious defects")],
  ["pr-merge-blocked-or-unlisted-target", msg("Blocked merges")],
  ["low-risk-tech-confirm", msg("Low-risk technical choices")],
  ["general-decision", msg("General decisions")],
  ["uncertain-risk", msg("Unclear risk")],
  ["destructive-git-or-push", msg("Destructive Git operations")],
  ["production-release", msg({ context: "a category of decisions" })`Releases`],
  ["pr-auto-merge", msg("Automatic merges")],
  ["external-blocker-requires-human", msg("Only you can do it")],
  ["visual-fidelity-waiver", msg("Visual waivers")],
]);

export const categoryName = (row: {
  readonly category: string;
  readonly label: string;
}): string | Msg => CATEGORIES.get(row.category) ?? (row.label || row.category);
