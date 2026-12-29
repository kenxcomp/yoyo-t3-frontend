import { MODEL_LAYERS, type ModelLayer, type ModelRole } from "@t3tools/yoyo-link/models";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { StateActions } from "../states/StatePage";
import { type ShownPlace, shownLayer } from "../target/target";
import { TargetChooser } from "../target/TargetChooser";
import { placeKey, shownRead } from "../target/shownRead";
import type { TargetModuleProps } from "../target/targetContext";
import { NoProject, TargetNotices } from "../target/TargetNotices";
import { NO_MODELS, WriteStatus } from "../target/WriteStatus";
import { Details } from "../ui/Details";
import { ModuleFrame, ModuleTitle, StatusText } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import { LayerRail, QuietRail } from "./LayerRail";
import { useLayerName } from "./modelCopy";
import { Presets, SkippedNote } from "./Presets";
import { SaveBar } from "./SaveBar";
import { Stages } from "./Stages";
import { type Models, useModels } from "./useModels";

import "./models.css";

export function ModelsModule(props: TargetModuleProps) {
  const { shown } = props;
  // A layer is chosen on the page itself, so the focus stays on the rail.
  const key = placeKey({ part: null, task: null }, shown);
  return (
    <ModuleFrame place={key}>
      {shown === null ? <NoProject /> : <ModelsContent key={key} {...props} shown={shown} />}
    </ModuleFrame>
  );
}

function ModelsContent(props: TargetModuleProps & { readonly shown: ShownPlace }) {
  const m = useMessages();
  const { shown, place, view: connection, targetActions, facts } = props;
  const layer = shownLayer(shown, place.part);
  const read = shownRead("models", connection, shown, place);
  const models = useModels(props, { shown, layer, read });
  const [skipped, setSkipped] = useState<ReadonlyArray<ModelRole>>([]);
  const { view, writing } = models;
  const data = read?.data ?? null;
  const thread = shown.conversation?.threadId ?? null;
  const chooser = (
    <TargetChooser projects={props.projects} shown={shown} choose={targetActions.choose} />
  );

  if (read !== null && (read.status === "damaged" || view === null || data === null)) {
    return (
      <>
        <div data-yoyo="state">
          <QuietRail />
          <div data-yoyo="state-place">{chooser}</div>
          <ModuleTitle>
            <T>The model settings can't be read.</T>
          </ModuleTitle>
          {read.status === "damaged" || data !== null ? (
            <p data-yoyo="lead">
              <T>Nothing was changed.</T>
            </p>
          ) : null}
          <StateActions>
            <YoyoButton look="ink" onClick={props.actions.refresh}>
              <T>Try again</T>
            </YoyoButton>
          </StateActions>
        </div>
        <TargetNotices shown={shown} choose={targetActions.choose} />
      </>
    );
  }
  return (
    <>
      <div data-yoyo="frame-top enter">
        <div data-yoyo="start-place">{chooser}</div>
        <ModuleTitle>
          <T>Who does which step</T>
        </ModuleTitle>
        <p data-yoyo="lead">
          <Lead shown={shown} layer={layer} />
        </p>
      </div>
      <LayerRail
        shown={shown}
        layer={layer}
        isReading={read === null}
        sizeOf={models.sizeOf}
        choose={(part, task) => {
          setSkipped([]);
          writing.clear();
          props.actions.go("models", { thread, task, part });
        }}
      />
      <OtherDrafts layer={layer} models={models} />
      {view === null || data === null ? null : (
        <>
          <Stages data={data} view={view} layer={layer} models={models} />
          <div data-yoyo="rule" />
          <Presets
            data={data}
            view={view}
            layer={layer}
            models={models}
            projectKey={
              connection.checkoutKeys.get(shown.project.checkoutId) ?? shown.project.checkoutId
            }
            onApplied={setSkipped}
          />
          <SaveBar data={data} view={view} layer={layer} models={models} />
        </>
      )}
      <TargetNotices
        shown={shown}
        dispatcher={models.dispatcher}
        needsConversation
        choose={targetActions.choose}
      />
      {view?.hasCatalog === false && thread !== null && writing.outcome?.status !== "facts" ? (
        <StatusText>
          <p>{facts === "pending" ? <T>Reading the available models…</T> : m(NO_MODELS)}</p>
        </StatusText>
      ) : null}
      {skipped.length > 0 ? (
        <StatusText>
          <SkippedNote roles={skipped} />
        </StatusText>
      ) : null}
      <WriteStatus writing={writing} />
      <Saved layer={layer} models={models} />
    </>
  );
}

function Lead({ shown, layer }: { readonly shown: ShownPlace; readonly layer: ModelLayer }) {
  switch (layer) {
    case "global":
      return <T>For all projects, unless a layer below has its own setting.</T>;
    case "project":
      return (
        <T>
          Only for <Var name="project">{shown.project.name}</Var>.
        </T>
      );
    case "thread":
      return shown.group === null ? (
        <T>Only for this conversation. What you don't change comes from the layer above.</T>
      ) : (
        <T>
          Only for “<Var name="group">{shown.group.name}</Var>”. What you don't change comes from
          the layer above.
        </T>
      );
    case "task": {
      const task = shown.group?.tasks.find(({ taskId }) => taskId === shown.taskId);
      return (
        <T>
          Only for the task “<Var name="task">{task?.title ?? shown.taskId}</Var>”.
        </T>
      );
    }
  }
}

/** A draft stays when another layer is shown, so the page names it. */
function OtherDrafts({ layer, models }: { readonly layer: ModelLayer; readonly models: Models }) {
  const layerName = useLayerName();
  const others = MODEL_LAYERS.filter((of) => of !== layer && models.sizeOf(of) > 0);
  return others.length === 0 ? null : (
    <div data-yoyo="other-drafts">
      {others.map((of) => (
        <p key={of}>
          <T>
            “<Var name="layer">{layerName(of)}</Var>” still has{" "}
            <Var name="count">{models.sizeOf(of)}</Var> unsaved changes
          </T>
        </p>
      ))}
    </div>
  );
}

/** What the last click on "Save" has saved. */
function Saved({ layer, models }: { readonly layer: ModelLayer; readonly models: Models }) {
  const gt = useGT();
  const layerName = useLayerName();
  const { saved } = models;
  if (saved === null) return null;
  if (saved.saved === "all") {
    return (
      <StatusText>
        <div data-yoyo="toast glass">{gt`Saved to “${{ layer: layerName(layer) }}”`}</div>
      </StatusText>
    );
  }
  return (
    <StatusText>
      <p>
        {saved.saved === "models" ? (
          <T>The models were saved, the design method was not.</T>
        ) : (
          <T>The design method was saved, the models were not.</T>
        )}
      </p>
      {saved.reason === null ? null : (
        <Details summary={gt({ context: "opens the reason" })`Why`}>
          <p data-yoyo="written">{saved.reason}</p>
        </Details>
      )}
    </StatusText>
  );
}
