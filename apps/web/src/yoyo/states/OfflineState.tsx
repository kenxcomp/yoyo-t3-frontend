import { msg, T, useGT, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { formatShortTimestamp } from "../../timestampFormat";
import type { OfflineReason } from "../connection/model";
import { YoyoButton } from "../ui/YoyoButton";
import { BackButton } from "./BackButton";
import { StateActions, StatePage } from "./StatePage";

const START_COMMAND =
  "node apps/yoyo-companion/dist/companion.mjs install --bridge <path>/t3-native-bridge.py";

const REASONS: Record<OfflineReason, string> = {
  companion_missing: msg(
    "The Yoyo companion is not running, or it does not know this frontend folder. To start it, run this in the folder of the Yoyo frontend, with the path of the bridge:",
  ),
  endpoint_invalid: msg("The file that leads to the companion can't be read."),
  development_server: msg(
    "This frontend comes from a development server. Choose its build folder in T3 Code instead.",
  ),
  companion_unreachable: msg("The companion does not answer."),
  companion_untrusted: msg("A message did not come from the companion that this window trusts."),
  bridge_unreachable: msg("The Yoyo service does not answer."),
  invalid_response: msg("The Yoyo service sent an answer that this page can't read."),
  contract_unsupported: msg(
    "The Yoyo service has another version than this page. Update Yoyo and this frontend, then reconnect.",
  ),
  helper_outdated: msg("The Yoyo helper on this Mac is older than this page."),
  bridge_missing: msg(
    "The Yoyo service was not found. Install the companion again with the right path.",
  ),
  bridge_failed: msg("The Yoyo service could not be started."),
  bridge_busy: msg("The Yoyo service is busy."),
  discovery_invalid: msg("The Yoyo service did not pass the safety check."),
  frontend_changed: msg("T3 Code uses another frontend now."),
  frontend_not_configured: msg("This frontend folder is not the one that T3 Code uses."),
  capacity: msg("Too many windows are connected. Close one of them."),
  contexts_invalid: msg("The Yoyo service did not accept the list of projects."),
  expired: msg("Connecting took too long."),
};

/** An agent on this machine can help with these. The other sentences name their own remedy. */
const RESTART_HELPS: ReadonlySet<OfflineReason> = new Set([
  "endpoint_invalid",
  "companion_unreachable",
  "companion_untrusted",
  "bridge_unreachable",
  "invalid_response",
  "bridge_failed",
  "bridge_busy",
  "discovery_invalid",
  "contexts_invalid",
  "expired",
]);

export function OfflineState(props: {
  readonly since: number;
  readonly reason: OfflineReason;
  readonly reconnect: () => void;
  readonly backToApp: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const time = formatShortTimestamp(new Date(props.since).toISOString(), timestampFormat);
  return (
    <StatePage line="broken" title={<T>The local connection is lost</T>}>
      <p data-yoyo="lead">
        <T>
          Running tasks are not affected. You can still answer questions in their conversations.
        </T>
      </p>
      <StateActions>
        <YoyoButton look="ink" onClick={props.reconnect}>
          <T context="button that connects the Yoyo page again">Reconnect</T>
        </YoyoButton>
        <BackButton onClick={props.backToApp} />
      </StateActions>
      <details data-yoyo="details">
        <summary data-yoyo="text">
          <T context="Yoyo page: opens the details of a lost connection">Show details</T>
          <svg viewBox="0 0 12 12" aria-hidden="true" data-yoyo="chevron">
            <path d="M4 2l4 4-4 4" />
          </svg>
        </summary>
        <div>
          <p>
            {props.reason === "contract_unsupported"
              ? gt`The connection ended at ${{ time }}.`
              : gt`The local service stopped responding at ${{ time }}. It is tried again every 30 seconds.`}
          </p>
          <p>{m(REASONS[props.reason])}</p>
          {props.reason === "companion_missing" ? (
            <p>
              <code>{START_COMMAND}</code>
            </p>
          ) : null}
          {RESTART_HELPS.has(props.reason) ? (
            <p>
              <T>If it stays away, ask the agent in any conversation to restart it.</T>
            </p>
          ) : null}
        </div>
      </details>
    </StatePage>
  );
}
