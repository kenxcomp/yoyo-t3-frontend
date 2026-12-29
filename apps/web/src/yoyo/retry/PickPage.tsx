import { T, useMessages, Var } from "gt-react";
import { useState } from "react";

import { hasCatalog } from "../models/modelsView";
import { choiceOf, isUsable } from "../models/routes";
import { isSameTarget, modelsTarget } from "../target/target";
import { NO_MODELS } from "../target/WriteStatus";
import { ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { Switch } from "../ui/Switch";
import { useNameList } from "../ui/useNameList";
import { Combinations } from "./Combinations";
import { Fork } from "./Fork";
import { ModelLane } from "./ModelLane";
import { MoreModels } from "./MoreModels";
import { PlanStatus } from "./PlanStatus";
import { RequestSlab } from "./RequestSlab";
import type { RetryPageProps } from "./RetryModule";
import { modelKey, startKey, useRetryForm } from "./retryMemory";
import { FolderNote, RetryTop } from "./RetryTop";
import { RoundsNote } from "./RoundsNote";
import {
  firstStart,
  momentOf,
  MODELS_LIMIT,
  promptOf,
  requestOf,
  suggestedModels,
} from "./retryView";
import { picksOf } from "./picks";
import { usePlan } from "./usePlan";

/** Which models try again, and what they are asked to do. */
export function PickPage(props: RetryPageProps) {
  const m = useMessages();
  const { retry, conversation, shown, view, data, localRounds, retryWrites: writes } = props;
  const [form, change] = useRetryForm(conversation.threadId);
  // A round that ends while the user is choosing must not become the start.
  const [start] = useState(() => form.start ?? firstStart(retry));
  const list = useNameList();
  const [missing, setMissing] = useState<ReadonlyArray<string>>([]);
  const moment = start === null ? null : momentOf(retry, start);
  const read = view.targets.models;
  const models =
    read !== null && isSameTarget(read.target, modelsTarget(shown, "project")) ? read.data : null;
  const catalog = models !== null && hasCatalog(models) ? models.catalog : [];
  const picks = picksOf({ form, change, catalog });
  const planning = usePlan(props);

  const suggested =
    models === null || moment === null
      ? []
      : suggestedModels({ view: retry, moment, combos: data.combos, models });
  const isListed = (key: string) => suggested.some((choice) => modelKey(choice) === key);
  const lanes = [...suggested, ...form.picked.filter((route) => !isListed(modelKey(route)))].map(
    ({ provider, model, label }) => ({ provider, model, label }),
  );

  const own = moment === null ? null : requestOf(retry, moment, localRounds);
  const key = start === null ? "" : startKey(start);
  const request = form.requests[key] ?? own?.text ?? "";
  const isReady =
    start !== null &&
    moment !== null &&
    writes.canPlan &&
    !conversation.isWorking &&
    picks.routes.length > 0 &&
    picks.routes.every((route) => isUsable(route, catalog)) &&
    request.trim() !== "";
  const plan = () => {
    if (!isReady) return;
    planning.plan({
      start,
      candidates: picks.routes,
      blind: form.blind,
      prompt: promptOf(request, form.extra),
    });
  };

  return (
    <>
      <RetryTop {...props} back={<T>Another round</T>}>
        <ModuleTitle>
          <T>Which models should try again?</T>
        </ModuleTitle>
        <p data-yoyo="lead">
          <T>Each one changes the code in its own copy.</T>
        </p>
      </RetryTop>
      {/* The message of this retry is what makes the conversation work. */}
      {planning.isRunning ? null : <FolderNote shown={shown} conversation={conversation} />}
      <PlanStatus {...props} planning={planning} />
      {moment === null && start !== null && "runId" in start && retry.roundsState !== "known" ? (
        <RoundsNote state={retry.roundsState} />
      ) : moment === null ? (
        <StatusText>
          <p>
            <T>This moment is no longer here. Choose another round.</T>
          </p>
        </StatusText>
      ) : null}
      {catalog.length === 0 ? (
        <StatusText>
          <p>
            {props.facts === "pending" || models === null ? (
              <T>Reading the available models…</T>
            ) : (
              m(NO_MODELS)
            )}
          </p>
        </StatusText>
      ) : null}
      {lanes.length === 0 ? null : (
        <Fork branches={lanes.map((lane) => (picks.isPicked(lane) ? "on" : "off"))}>
          <div>
            {lanes.map((lane) => (
              <ModelLane
                key={modelKey(lane)}
                model={lane}
                choice={choiceOf(lane, catalog)}
                picks={picks}
              />
            ))}
          </div>
        </Fork>
      )}
      {catalog.length === 0 ? null : (
        <MoreModels catalog={catalog} shown={lanes} picks={picks} isAlone={lanes.length === 0} />
      )}
      {form.picked.length >= MODELS_LIMIT ? (
        <p data-yoyo="slab-below">
          <T>12 models at most</T>
        </p>
      ) : null}
      {missing.length > 0 ? (
        <StatusText>
          <p>
            <T>
              Left out, no longer available: <Var>{list(missing)}</Var>
            </T>
          </p>
        </StatusText>
      ) : null}
      <RequestSlab
        request={request}
        onRequest={(text) => change({ requests: { ...form.requests, [key]: text } })}
        hasAttachments={own?.hasAttachments === true}
        extra={form.extra}
        onExtra={(extra) => change({ extra })}
        count={picks.routes.length}
        isReady={isReady}
        isBusy={planning.isRunning}
        onSend={plan}
      />
      <div data-yoyo="slab-below pick-options">
        <div>
          <Switch quiet checked={form.blind} onChange={(blind) => change({ blind })}>
            <T>Don't tell me yet which model did what</T>
          </Switch>
          {form.blind ? (
            <p>
              <T>The list of conversations still shows the model names.</T>
            </p>
          ) : null}
        </div>
        <Combinations
          {...props}
          catalog={catalog}
          routes={picks.routes}
          onUse={(picked, left) => {
            picks.replace(picked);
            setMissing(left);
          }}
        />
      </div>
    </>
  );
}
