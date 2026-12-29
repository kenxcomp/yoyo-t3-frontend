import type { RetrySnapshot } from "@t3tools/yoyo-link/retry";
import { T, useGT } from "gt-react";

import { ConfirmSlab } from "../ui/ConfirmSlab";
import { GlassSlab } from "../ui/GlassSlab";
import { keepFocusInModule } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { RetryPageProps } from "./RetryModule";
import { useRetryForm } from "./retryMemory";
import { isReservedName, type Moment, MOMENT_NAME_LIMIT } from "./retryView";

interface MomentProps extends RetryPageProps {
  readonly moment: Moment;
  readonly isRemoving: boolean;
  readonly setRemoving: (snapshotId: string | null) => void;
}

/** What can be done with the selected round or moment. */
export function MomentActions(props: MomentProps) {
  const { moment, conversation, retryWrites: writes, actions, isRemoving, setRemoving } = props;
  const { snapshot, round } = moment;
  const [form, change] = useRetryForm(conversation.threadId);
  const canStart = writes.canPlan && !conversation.isWorking;
  const of = snapshot?.snapshotId ?? round?.runId ?? "";

  if (form.naming?.of === of) return <MomentName key={of} {...props} text={form.naming.text} />;
  if (isRemoving && snapshot !== null) {
    return (
      <ConfirmSlab
        text={<T>The saved code is gone after that.</T>}
        back={<T>Cancel</T>}
        confirm={<T context="removes a saved moment">Remove</T>}
        canConfirm={writes.canWrite}
        onBack={() => setRemoving(null)}
        onConfirm={() =>
          writes.change(
            { action: "snapshot.delete", params: { snapshotId: snapshot.snapshotId } },
            () => setRemoving(null),
          )
        }
      />
    );
  }
  return (
    <div data-yoyo="moment-actions">
      {snapshot !== null && round === null ? <p data-yoyo="moment-name">{snapshot.label}</p> : null}
      <div data-yoyo="actions">
        <YoyoButton
          look="primary"
          disabled={!canStart}
          onClick={() => {
            change({ start: moment.start });
            actions.go("retry", { thread: conversation.threadId, part: "pick" });
          }}
        >
          <T>Retry from here</T>
        </YoyoButton>
        {moment.canSave ? (
          <YoyoButton
            look="text"
            disabled={!canStart}
            onClick={() => change({ start: moment.start, naming: { of, text: "" } })}
          >
            <T>Save this moment first</T>
          </YoyoButton>
        ) : null}
        {snapshot === null ? null : (
          <SavedActions
            snapshot={snapshot}
            canWrite={writes.canWrite}
            rename={() => change({ naming: { of, text: snapshot.label } })}
            remove={() => setRemoving(snapshot.snapshotId)}
          />
        )}
      </div>
      {snapshot?.inUse === true ? (
        <p data-yoyo="slab-below">
          <T>Used by a retry that is still open</T>
        </p>
      ) : null}
    </div>
  );
}

function SavedActions(props: {
  readonly snapshot: RetrySnapshot;
  readonly canWrite: boolean;
  readonly rename: () => void;
  readonly remove: () => void;
}) {
  return (
    <>
      <YoyoButton look="text" disabled={!props.canWrite} onClick={props.rename}>
        <T context="gives a saved moment another name">Rename</T>
      </YoyoButton>
      <YoyoButton
        look="text"
        disabled={!props.canWrite || props.snapshot.inUse}
        onClick={props.remove}
      >
        <T>Remove this moment</T>
      </YoyoButton>
    </>
  );
}

const takeFocus = (element: HTMLElement | null) => element?.focus();

/** The name of a round that is saved, or another name of a saved moment. */
function MomentName(props: MomentProps & { readonly text: string }) {
  const gt = useGT();
  const { moment, conversation, retryWrites: writes, text } = props;
  const { snapshot, round } = moment;
  const [form, change] = useRetryForm(conversation.threadId);
  const name = text.trim();
  const isReserved = isReservedName(name);
  const n = round?.ordinal ?? 0;
  const close = () => {
    change({ naming: null });
    keepFocusInModule();
  };
  const canSave =
    !isReserved &&
    (snapshot === null
      ? moment.canSave && writes.canPlan && !conversation.isWorking
      : writes.canWrite && name !== "" && name !== snapshot.label);
  const save = () => {
    if (!canSave) return;
    const after = ({ status }: { readonly status: string }) => {
      if (status === "done") close();
    };
    if (snapshot !== null) {
      const params = { snapshotId: snapshot.snapshotId, label: name };
      writes.change({ action: "snapshot.rename", params }, after);
    } else if (round !== null) {
      const anchor = { type: "run", runId: round.runId } as const;
      const label = name === "" ? gt`Round ${{ n }}` : name;
      writes.change({ action: "snapshot.create", params: { anchor, label } }, (outcome) => {
        // The newest round is now the saved moment.
        if (outcome.status === "done") change({ start: null });
        after(outcome);
      });
    }
  };
  return (
    <>
      <GlassSlab>
        <form
          data-yoyo="say"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.stopPropagation();
            close();
          }}
        >
          <input
            ref={takeFocus}
            aria-label={gt`Name of this moment`}
            placeholder={round === null ? undefined : gt`Give round ${{ n }} a name`}
            maxLength={MOMENT_NAME_LIMIT}
            value={text}
            onChange={(event) =>
              change({ naming: { of: form.naming?.of ?? "", text: event.target.value } })
            }
          />
          <YoyoButton look="text" onClick={close}>
            <T>Cancel</T>
          </YoyoButton>
          <YoyoButton look="primary" type="submit" disabled={!canSave}>
            <T context="Yoyo page: keeps what was typed">Save</T>
          </YoyoButton>
        </form>
      </GlassSlab>
      {isReserved ? (
        <p data-yoyo="slab-below" role="status">
          <T>Names that begin with “Auto (” are kept for automatic copies. Choose another one.</T>
        </p>
      ) : null}
      {snapshot === null && !moment.canSave ? (
        <p data-yoyo="slab-below">
          <T>This round can't be saved any more. Only the newest one has its code.</T>
        </p>
      ) : null}
    </>
  );
}
