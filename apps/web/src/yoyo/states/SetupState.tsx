import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, T, useGT, useMessages } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import type { SetupCommand } from "../setup/setupCommand";
import { YoyoButton } from "../ui/YoyoButton";
import { BackButton } from "./BackButton";
import { StateActions, StatePage } from "./StatePage";

export type SetupCause =
  /** No helper answers, and this window was not connected yet. */
  "first_use" | "helper_outdated" | "contract_unsupported" | "bridge_missing";

const PASTE = msg(
  "Open the Terminal app, paste this command and press Return. This page connects by itself.",
);
const UPDATE = msg("Yoyo needs an update");

const COPY: Record<SetupCause, { readonly title: string; readonly lead: string }> = {
  first_use: { title: msg("Set up Yoyo on this Mac"), lead: PASTE },
  helper_outdated: { title: UPDATE, lead: PASTE },
  contract_unsupported: {
    title: UPDATE,
    lead: msg("Open the Terminal app, paste this command and press Return. Then choose Reconnect."),
  },
  bridge_missing: {
    title: msg("Yoyo was not found"),
    // This window was allowed before, and setup restarts the helper, which forgets every window.
    lead: msg(
      "Open the Terminal app, paste this command and press Return. This page then asks you to connect again.",
    ),
  },
};

function CopyCommandButton({ command }: { readonly command: string | null }) {
  const gt = useGT();
  const m = useMessages();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "command",
      unavailableMessage: msg("Clipboard API is unavailable while copying command."),
      failureMessage: msg("Failed to copy command to the clipboard."),
    },
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: gt`Failed to copy`,
        description: thrownErrorMessage(error, m) ?? error.message,
      });
    },
  });
  return (
    <>
      <YoyoButton
        look="primary"
        disabled={command === null}
        onClick={() => {
          if (command !== null) copyToClipboard(command);
        }}
      >
        {isCopied ? <T>Copied</T> : <T>Copy command</T>}
      </YoyoButton>
      <span role="status" className="sr-only">
        {isCopied ? <T>Copied</T> : null}
      </span>
    </>
  );
}

/** The page while Yoyo has to be installed or updated: one command to copy. */
export function SetupState(props: {
  readonly cause: SetupCause;
  readonly command: SetupCommand | null;
  readonly reconnect: () => void;
  readonly backToApp: () => void;
}) {
  const m = useMessages();
  const { cause, command } = props;
  const { title, lead } = COPY[cause];
  const hasProgram = command?.kind !== "without_setup";
  const line = command === null || command.kind === "without_setup" ? null : command.command;
  return (
    <StatePage line="quiet" title={m(title)}>
      {hasProgram ? (
        <>
          <p data-yoyo="lead">{m(lead)}</p>
          {cause === "first_use" ? (
            <p data-yoyo="lead">
              <T>If Yoyo worked before, the same command repairs it.</T>
            </p>
          ) : null}
          {line === null ? null : (
            <p data-yoyo="command">
              <code>{line}</code>
            </p>
          )}
          {command?.kind === "default" ? (
            <p data-yoyo="lead">
              <T>If you chose another frontend folder in T3 Code, use the path of that folder.</T>
            </p>
          ) : null}
        </>
      ) : (
        <p data-yoyo="lead">
          <T>
            This frontend was built without the setup program. Install the release package of the
            Yoyo frontend and choose it in T3 Code.
          </T>
        </p>
      )}
      <StateActions>
        {hasProgram ? <CopyCommandButton command={line} /> : null}
        {cause === "contract_unsupported" ? (
          <YoyoButton look="ghost" onClick={props.reconnect}>
            <T context="button that connects the Yoyo page again">Reconnect</T>
          </YoyoButton>
        ) : null}
        <BackButton onClick={props.backToApp} />
      </StateActions>
    </StatePage>
  );
}
