import { type AuditCategory, type RuleScope, RuleRevoked } from "@t3tools/yoyo-link/audit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import type { ReviewSummary } from "../connection/model";
import type { TargetModuleProps } from "../target/targetContext";
import { useWrite } from "../target/useWrite";
import type { ReviewWrite, WriteOutcome } from "../writes/write";

const decodeRevoked = Schema.decodeUnknownOption(RuleRevoked);

const seenOf = ({ category, decisions }: AuditCategory) => ({
  category,
  decisions: decisions.map(({ id, digest }) => ({ id, digest })),
});

/** What the page can change. Every function sends exactly what is on the screen at the click. */
export function useReviewWrites(props: TargetModuleProps, review: ReviewSummary | null) {
  const writing = useWrite("review", props);
  const [isGlobalLeft, setGlobalLeft] = useState(false);
  const data = review?.data ?? null;
  const scope = data?.audit.scope ?? null;
  const threadId = props.shown?.conversation?.threadId ?? null;
  const threadScope = scope?.threadScope ?? null;
  const dispatcher = writing.dispatcher ?? (scope?.role === "dispatcher" ? { link: null } : null);
  const digest = data?.audit.rules.digest ?? null;
  const session = data?.shown?.session.session ?? null;
  const canWrite =
    review !== null &&
    threadId !== null &&
    threadScope !== null &&
    dispatcher === null &&
    !writing.isBusy;

  const send = (
    expected: string,
    change: ReviewWrite["change"],
    after?: (outcome: WriteOutcome) => void,
  ) => {
    if (review === null || threadId === null || threadScope === null) return;
    setGlobalLeft(false);
    const { target } = review;
    const { instanceId } = props.view;
    writing.write(
      { module: "review", instanceId, target, threadId, threadScope, expected, change },
      after,
    );
  };

  return {
    writing,
    dispatcher,
    /** A project rule was taken back, but the one for all projects goes on. */
    isGlobalLeft,
    canConfirm: canWrite && session !== null,
    canChangeRules: canWrite && digest !== null,
    confirm: (category: AuditCategory, done: () => void) => {
      if (session === null) return;
      send(
        category.revision,
        { action: "confirm", session, params: seenOf(category) },
        ({ status }) => {
          if (status === "done") done();
        },
      );
    },
    createRule: (category: AuditCategory) => {
      if (session === null || digest === null) return;
      send(digest, {
        action: "rule.create",
        session,
        params: { ...seenOf(category), scope: "project" },
      });
    },
    revokeRule: (category: string, of: RuleScope) => {
      if (digest === null) return;
      send(digest, { action: "rule.revoke", params: { category, scope: of } }, (outcome) => {
        if (outcome.status !== "done") return;
        const revoked = Option.getOrNull(decodeRevoked(outcome.result));
        setGlobalLeft(revoked !== null && revoked.effective !== null);
      });
    },
    moveRule: (category: string, from: RuleScope, to: RuleScope) => {
      if (digest !== null) send(digest, { action: "rule.move", params: { category, from, to } });
    },
  };
}

export type ReviewWrites = ReturnType<typeof useReviewWrites>;
