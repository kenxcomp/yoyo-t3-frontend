import type { HubItem } from "@t3tools/yoyo-link/hub";
import { useState } from "react";

import {
  type Delivery,
  deliveryKey,
  type StrictPreview,
  type SubmitResult,
} from "../delivery/delivery";
import type { ModuleContext } from "../modulePlace";
import { keepFocusInModule } from "../ui/ModuleFrame";
import { answerOf, draftOf, keepDraft, type useHubMemory } from "./hubMemory";
import { isPassedOn as isReplyPassedOn, numberOf, recommendedOption } from "./hubView";
import { useSubmit } from "./useSubmit";

/** Phases after which the same question can be answered again without another click. */
const isOpenAgain = ({ phase }: Delivery): boolean =>
  phase.status === "not_sent" ||
  phase.status === "refused_now" ||
  (phase.status === "unknown" && phase.canEnterAgain);

/** An earlier revision had an answer that the hub did not use. */
const isAnswerOutdated = (item: HubItem, deliveries: ReadonlyMap<string, Delivery>): boolean =>
  [...deliveries.values()].some(
    ({ kind, about, phase, text }) =>
      kind === "answer" &&
      text !== null &&
      "item" in about &&
      about.item !== item.version &&
      numberOf(about.item) === numberOf(item.version) &&
      phase.status === "outdated" &&
      phase.reason === "changed",
  );

/** The way of one question from the form to the message. */
export function useAnswer({
  item,
  firstKey,
  memory: [memory, changeMemory],
  deliveries,
  hubWorking,
  actions,
}: Pick<ModuleContext, "deliveries" | "hubWorking" | "actions"> & {
  readonly item: HubItem;
  /** The key of the revision that was on the page first. */
  readonly firstKey: string;
  readonly memory: ReturnType<typeof useHubMemory>;
}) {
  const sending = useSubmit(actions, "answer");
  const [strict, setStrict] = useState<{
    readonly preview: StrictPreview;
    readonly hasChanged: boolean;
  } | null>(null);
  const [chatOnly, setChatOnly] = useState<string | null>(null);
  const [again, setAgain] = useState<string | null>(null);

  const key = deliveryKey.answer(item);
  const delivery = deliveries.get(key) ?? null;
  const attempt = delivery?.attempt ?? 0;
  const stored = draftOf(memory, item, deliveries);
  const isRevised = stored === null ? firstKey !== key : stored.key !== key;
  const recommended = recommendedOption(item);
  const draft = {
    text: stored?.text ?? "",
    // Nobody has chosen an option of a revision that has just appeared.
    option: isRevised ? null : stored === null ? recommended : stored.option,
  };
  const hadAnswer = stored === null ? recommended !== null : answerOf(stored) !== null;
  // An answer to this revision, from wherever, says more than the change.
  const isUntouched = delivery === null && item.pendingReply === null;
  const hasChanged =
    isUntouched &&
    ((isRevised && hadAnswer) || (stored?.key !== key && isAnswerOutdated(item, deliveries)));

  const isStrictHere =
    strict !== null &&
    deliveryKey.answer(strict.preview.item) === key &&
    (delivery === null || isOpenAgain(delivery) || again === `${key} ${attempt}`);
  const isChatOnly = item.interaction.mode !== "answer" || chatOnly === key;
  const isPassedOn = isReplyPassedOn(item, delivery);
  const canAnswer =
    !isChatOnly &&
    !isPassedOn &&
    (delivery === null ||
      isOpenAgain(delivery) ||
      (delivery.phase.status === "not_recorded" && again === `${key} ${attempt}`));

  const take = (result: SubmitResult | null) => {
    if (result?.status === "answer_changed") {
      setStrict({ preview: result.preview, hasChanged: true });
      return;
    }
    if (result?.status === "refused") {
      if (result.reason === "chat_only") {
        setChatOnly(key);
        sending.setProblem(null);
      }
      setStrict(null);
    }
    if (result?.status === "sent" || result?.status === "already") {
      setStrict(null);
      setAgain(null);
    }
    keepFocusInModule();
  };

  const reply = async () => {
    const answer = answerOf(draft);
    if (answer === null) return;
    changeMemory(keepDraft(item, draft));
    if (!item.strict) {
      take(
        await sending.submit({
          kind: "answer",
          item,
          answer,
          confirmed: null,
          shownAttempt: attempt,
        }),
      );
      return;
    }
    const result = await sending.run(() => actions.prepareAnswer(item, answer));
    if (result?.status === "prepared") setStrict({ preview: result.preview, hasChanged: false });
    else take(result);
  };

  const confirm = async () => {
    if (strict === null) return;
    const { preview } = strict;
    take(
      await sending.submit({
        kind: "answer",
        item: preview.item,
        answer: preview.answer,
        confirmed: preview,
        shownAttempt: deliveries.get(deliveryKey.answer(preview.item))?.attempt ?? 0,
      }),
    );
  };

  return {
    delivery,
    sending,
    draft,
    hasChanged,
    isChatOnly,
    /** The hub refuses a queued confirmation, and a queued answer to a changed question. */
    isHubBusy: hubWorking && (item.strict || item.rev > 1),
    strict: isStrictHere && canAnswer ? strict : null,
    canAnswer,
    isPassedOn,
    change: (next: typeof draft) => changeMemory(keepDraft(item, next)),
    reply,
    confirm,
    goBack: () => {
      setStrict(null);
      sending.setProblem(null);
    },
    answerAgain: () => setAgain(`${key} ${attempt}`),
  };
}
