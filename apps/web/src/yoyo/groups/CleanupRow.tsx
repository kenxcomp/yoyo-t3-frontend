import type { SettlePreview } from "@t3tools/yoyo-link/groups";
import { msg, Plural, T, useGT, useMessages, Var } from "gt-react";
import { type ReactNode, useState } from "react";

import type { ModuleActions } from "../modulePlace";
import { DeliveryWays } from "../hub/DeliveryWays";
import { useSubmit } from "../hub/useSubmit";
import { NOT_RECORDED_YET, UNCLEAR } from "../states/sendingCopy";
import type { DotGlyphKind } from "../ui/dots";
import { DotGlyph } from "../ui/DotGlyph";
import { ListRow } from "../ui/ListRow";
import { YoyoButton } from "../ui/YoyoButton";
import {
  attemptOf,
  type CleanupEntry,
  type CleanupStage,
  folderName,
  hasUnlistedBranches,
  refusalText,
  whyNotCheckedAgain,
} from "./cleanup";

const NOT_INCLUDED = msg("Not included");
const ASKED = msg("Asked for cleanup");

const STATES: Record<CleanupStage["is"], string | null> = {
  looking: msg("Checking…"),
  ready: null,
  refused: NOT_INCLUDED,
  unchecked: NOT_INCLUDED,
  changed: NOT_INCLUDED,
  asked: ASKED,
  slow: ASKED,
  unclear: ASKED,
  lost: msg("Not recorded"),
  cleaning: msg("Cleaning up"),
  settled: msg("Wrapped up"),
};
const NOT_SENT = msg("Not sent");

const GLYPHS: Record<CleanupStage["is"], DotGlyphKind> = {
  looking: "idle",
  ready: "done",
  refused: "off",
  unchecked: "off",
  changed: "off",
  asked: "hold",
  slow: "hold",
  unclear: "hold",
  lost: "off",
  cleaning: "run",
  settled: "done",
};

/** One task of the wrap-up. A task that is left out stays in the list with its reason. */
export function CleanupRow(props: {
  readonly entry: CleanupEntry;
  readonly stage: CleanupStage;
  readonly lookAgain: () => void;
  readonly actions: ModuleActions;
}) {
  const m = useMessages();
  const { entry, stage, lookAgain, actions } = props;
  const { group } = entry.row;
  const sending = useSubmit(actions, "settle");
  const attempt = "delivery" in stage && stage.delivery !== null ? attemptOf(stage.delivery) : null;
  const [checked, setChecked] = useState<{
    readonly attempt: string | null;
    readonly notice: string | null;
  } | null>(null);
  const checkAgain = async (key: string) => {
    setChecked(null);
    const result = await sending.checkAgain(key);
    setChecked({ attempt, notice: whyNotCheckedAgain(result) });
    return result;
  };
  // The reason belongs to the attempt that was checked, and only while its outcome is unclear.
  const problem =
    stage.is === "unclear" && checked?.attempt === attempt
      ? (checked.notice ?? sending.problem?.text ?? null)
      : null;
  const lead = group.link ?? group.leadThreadId;
  const state =
    stage.is === "ready" && stage.problem.length > 0 && !stage.problem.includes(UNCLEAR)
      ? NOT_SENT
      : STATES[stage.is];
  return (
    <div role="group" aria-label={entry.row.name}>
      <ListRow
        mark={<DotGlyph kind={GLYPHS[stage.is]} />}
        text={entry.row.name}
        note={group.repository}
        state={state === null ? null : m(state)}
      />
      <div aria-live="polite" data-yoyo="cleanup">
        {problem === null ? null : <p>{m(problem)}</p>}
        <StageBody
          stage={stage}
          lead={lead}
          lookAgain={lookAgain}
          open={(thread) => actions.openConversation({ thread })}
        />
        {"delivery" in stage &&
        stage.delivery !== null &&
        stage.is !== "settled" &&
        stage.delivery.phase.status !== "sending" ? (
          <div data-yoyo="actions">
            {stage.is === "lost" ? (
              <YoyoButton look="ghost" onClick={lookAgain}>
                <T>Look again</T>
              </YoyoButton>
            ) : null}
            <DeliveryWays
              delivery={stage.delivery}
              actions={actions}
              sending={{ isBusy: sending.isBusy, checkAgain }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function StageBody(props: {
  readonly stage: CleanupStage;
  readonly lead: string | null;
  readonly lookAgain: () => void;
  readonly open: (thread: string) => void;
}): ReactNode {
  const m = useMessages();
  const { stage, lead, lookAgain, open } = props;
  switch (stage.is) {
    case "ready":
      return (
        <>
          {stage.problem.map((text) => (
            <p key={text}>{m(text)}</p>
          ))}
          <PreviewNotes preview={stage.preview} lead={lead} open={open} />
          {stage.problem.includes(UNCLEAR) && !hasUnlistedBranches(stage.preview) ? (
            <LeadButton thread={lead} open={open} />
          ) : null}
        </>
      );
    case "refused":
      return (
        <>
          <p>{m(refusalText(stage.refusal))}</p>
          <LeadButton thread={stage.refusal.conversation ?? lead} open={open} />
        </>
      );
    case "unchecked":
      return (
        <>
          <p>
            <T>It couldn't be checked.</T>
          </p>
          <div data-yoyo="actions">
            <YoyoButton look="ghost" onClick={lookAgain}>
              <T>Try again</T>
            </YoyoButton>
          </div>
        </>
      );
    case "changed":
      return (
        <>
          <p>
            <T>This changed. Look again.</T>
          </p>
          <div data-yoyo="actions">
            <YoyoButton look="ghost" onClick={lookAgain}>
              <T>Look again</T>
            </YoyoButton>
          </div>
        </>
      );
    case "slow":
      return <p>{m(NOT_RECORDED_YET)}</p>;
    case "unclear":
      return <p>{m(UNCLEAR)}</p>;
    case "lost":
      return (
        <p>
          <T>The cleanup wasn't recorded. Its conversation says why.</T>
        </p>
      );
    default:
      return null;
  }
}

function LeadButton(props: {
  readonly thread: string | null;
  readonly open: (thread: string) => void;
}) {
  const { thread } = props;
  return thread === null ? null : (
    <div data-yoyo="actions">
      <YoyoButton look="ghost" onClick={() => props.open(thread)}>
        <T>Open conversation</T>
      </YoyoButton>
    </div>
  );
}

/** What a person should know before the click, without opening the details. */
function PreviewNotes(props: {
  readonly preview: SettlePreview;
  readonly lead: string | null;
  readonly open: (thread: string) => void;
}) {
  const gt = useGT();
  const { preview } = props;
  const changed = [
    ...(preview.changes.length === 0
      ? []
      : [{ key: "", folder: gt`the task's folder`, count: preview.changes.length }]),
    ...preview.worktrees
      .filter(({ removable, changes }) => removable && changes.length > 0)
      .map(({ path, changes }) => ({ key: path, folder: folderName(path), count: changes.length })),
  ];
  return (
    <>
      {changed.map(({ key, folder, count }) => (
        <UncommittedFiles key={key} count={count} folder={folder} />
      ))}
      {hasUnlistedBranches(preview) ? (
        <>
          <p>
            <T>Some branches can't be listed</T>
          </p>
          <LeadButton thread={props.lead} open={props.open} />
        </>
      ) : null}
    </>
  );
}

function UncommittedFiles({ count, folder }: { readonly count: number; readonly folder: string }) {
  return (
    <p>
      <T>
        <Plural
          n={count}
          one={
            <>
              1 uncommitted file in <Var>{folder}</Var>
            </>
          }
        >
          <Var>{count}</Var> uncommitted files in <Var>{folder}</Var>
        </Plural>
      </T>
    </p>
  );
}
