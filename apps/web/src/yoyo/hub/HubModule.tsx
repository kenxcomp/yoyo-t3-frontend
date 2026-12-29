import type { HubItem } from "@t3tools/yoyo-link/hub";
import { msg, Plural, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { isHubFirstUse, type YoyoHubSummary } from "../connection/model";
import { type Delivery, deliveryKey } from "../delivery/delivery";
import type { ModuleContext } from "../modulePlace";
import { NOT_OPEN } from "../states/sendingCopy";
import { StatePage } from "../states/StatePage";
import { BackLink } from "../ui/BackLink";
import { BusLine } from "../ui/BusLine";
import { ModuleFrame, ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { HubNotes, NextItems, TodayList } from "./HubLists";
import { useHubMemory } from "./hubMemory";
import { HubOff } from "./HubOff";
import { answerProgress, type HubPage, hubPage, numberOf, openItems } from "./hubView";
import { NewRequest } from "./NewRequest";
import { busNodes, OpenItem } from "./OpenItem";
import { OpenRequests } from "./OpenRequests";
import { RecordedToast } from "./RecordedToast";

import "./hub.css";

export interface HubModuleProps extends ModuleContext {
  readonly hub: YoyoHubSummary;
  readonly turnOnHub: () => Promise<void>;
}

const CLOSED_ELSEWHERE = msg("This question was closed elsewhere.");

/** The question on the page. A poll keeps it, also in a newer revision. */
interface Kept {
  readonly number: string;
  readonly version: string;
  /** The key of the revision that was shown first. */
  readonly firstKey: string;
  readonly key: string;
}

const keptOf = (item: HubItem, before: Kept | null): Kept => {
  const number = numberOf(item.version);
  const key = deliveryKey.answer(item);
  return {
    number,
    version: item.version,
    key,
    firstKey: before?.number === number ? before.firstKey : key,
  };
};

export function HubModule(props: HubModuleProps) {
  const { place } = props;
  return (
    <ModuleFrame place={JSON.stringify([place.item, place.request])}>
      <HubContent {...props} />
      <RecordedToast deliveries={props.deliveries} />
    </ModuleFrame>
  );
}

function HubContent(props: HubModuleProps) {
  const gt = useGT();
  const { hub, place, deliveries, actions } = props;
  const memory = useHubMemory();
  const [kept, setKept] = useState<Kept | null>(null);
  const [left, setLeft] = useState<Kept | null>(null);
  // "never" proves the first use by itself, also if the rest of the answer can't be read.
  const page: HubPage = isHubFirstUse(hub)
    ? { page: "never" }
    : hubPage({ hub, place, kept: kept?.number ?? memory[0].edited, deliveries });

  const item = page.page === "item" ? page.item : null;
  const now = item === null ? null : keptOf(item, kept);
  if (now !== null && now.key !== kept?.key) {
    if (kept !== null && kept.number !== now.number) setLeft(kept);
    setKept(now);
  }

  switch (page.page) {
    case "loading":
      return <StatePage line="quiet" label={gt`Connecting`} />;
    case "never":
    case "retired":
    case "unreadable":
    case "incomplete":
      return (
        <HubOff page={page.page} data={hub.data} turnOnHub={props.turnOnHub} actions={actions} />
      );
    case "quiet":
    case "request":
      return (
        <RequestPage
          {...props}
          isQuiet={page.page === "quiet"}
          notice={page.page === "quiet" ? goneNotice(props, kept) : null}
          memory={memory}
        />
      );
    case "item": {
      if (hub.data === null || now === null) return null;
      const next = page.others.find((other) => answerProgress(other, deliveries) === null) ?? null;
      return (
        <>
          <OpenItem
            key={now.number}
            hub={hub.data}
            item={page.item}
            firstKey={now.firstKey}
            next={next}
            notice={goneNotice(props, left)}
            memory={memory}
            deliveries={deliveries}
            hubWorking={props.hubWorking}
            actions={actions}
          />
          <div data-yoyo="lists">
            <NextItems items={page.others} deliveries={deliveries} go={actions.go} />
            <HubNotes
              hub={hub.data}
              isPartial={hub.status === "partial"}
              isComplete={hub.complete}
            />
          </div>
        </>
      );
    }
  }
}

/** Says why the question that the user wanted, or had before, is not on the page. */
function goneNotice(
  { hub, place, deliveries }: Pick<HubModuleProps, "hub" | "place" | "deliveries">,
  before: Kept | null,
): string | null {
  const isOpen = (version: string) =>
    openItems(hub).some((item) => numberOf(item.version) === numberOf(version));
  const deliveryOf = (version: string): Delivery | undefined =>
    [...deliveries.values()].findLast(
      ({ kind, about }) => kind === "answer" && "item" in about && about.item === version,
    );
  const wanted = place.item ?? before?.version ?? null;
  if (wanted === null || isOpen(wanted)) return null;
  const phase = deliveryOf(wanted)?.phase;
  if (phase?.status === "outdated" && phase.reason === "closed") return CLOSED_ELSEWHERE;
  if (phase?.status === "no_longer_listed") return NOT_OPEN;
  // Only a complete list proves that a question has gone.
  return place.item !== null && hub.complete && phase?.status !== "recorded" ? NOT_OPEN : null;
}

/** The page for a new request: opened by the user, or because nothing waits. */
function RequestPage(
  props: HubModuleProps & {
    readonly isQuiet: boolean;
    readonly notice: string | null;
    readonly memory: ReturnType<typeof useHubMemory>;
  },
) {
  const m = useMessages();
  const { hub, isQuiet, deliveries, actions } = props;
  if (hub.data === null) return null;
  const { bus, requests } = hub.data;
  const connected = bus.length;
  return (
    <>
      <div data-yoyo={isQuiet ? "frame-top state enter" : "frame-top enter"}>
        {isQuiet ? null : (
          <BackLink onClick={() => actions.go("hub")}>
            <T>Back to open items</T>
          </BackLink>
        )}
        <BusLine nodes={busNodes(hub.data, null)} />
        <ModuleTitle>
          {isQuiet ? <T>Nothing needs you</T> : <T>What do you want to do?</T>}
        </ModuleTitle>
        <p data-yoyo="lead">
          {isQuiet ? (
            <T>
              <Plural n={connected} one={<>1 project is connected.</>}>
                <Var>{connected}</Var> projects are connected.
              </Plural>
            </T>
          ) : (
            <T>One sentence is enough. The hub finds the right project.</T>
          )}
        </p>
      </div>
      {props.notice === null ? null : (
        <StatusText>
          <p>{m(props.notice)}</p>
        </StatusText>
      )}
      <NewRequest deliveries={deliveries} memory={props.memory} actions={actions} />
      <div data-yoyo="lists">
        <OpenRequests
          requests={requests}
          deliveries={deliveries}
          hubWorking={props.hubWorking}
          actions={actions}
        />
        {isQuiet ? <TodayList hub={hub.data} /> : null}
        <HubNotes hub={hub.data} isPartial={hub.status === "partial"} isComplete={hub.complete} />
      </div>
    </>
  );
}
