import type { BridgeModels, DesignMode, ModelLayer } from "@t3tools/yoyo-link/models";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Segmented } from "../ui/RadioGroup";
import { YoyoButton } from "../ui/YoyoButton";
import { changeDesign, type LayerDraft } from "./draft";
import { type DesignView, outerLayers } from "./modelsView";
import type { Models } from "./useModels";

const PROMPT_LIMIT = 1_000;

/** What applies if the layer sets nothing itself. */
const inheritedDesign = ({ policy }: BridgeModels, layer: ModelLayer) => {
  const outer = outerLayers(layer)
    .toReversed()
    .map((of) => policy.layers[of]);
  return {
    mode: outer.find(({ uiDesign }) => uiDesign != null)?.uiDesign ?? ("dual-model" as const),
    prompt: outer.find(({ uiDesignPrompt }) => uiDesignPrompt != null)?.uiDesignPrompt ?? "",
  };
};

/** The design method with what is not saved. */
export const draftedDesign = (
  draft: LayerDraft,
  data: BridgeModels,
  layer: ModelLayer,
  shown: DesignView,
): DesignView => {
  const { design } = draft;
  if (design === null) return shown;
  const inherited = inheritedDesign(data, layer);
  return {
    mode: design.mode ?? inherited.mode,
    prompt: design.prompt ?? inherited.prompt,
    isOwn: design.mode !== null || design.prompt !== null,
    canChange: shown.canChange,
  };
};

/** Two models that compete, or a tool outside of T3 Code that gets a prompt. */
export function DesignMethod(props: {
  readonly data: BridgeModels;
  readonly layer: ModelLayer;
  readonly models: Models;
  /** With the draft. */
  readonly design: DesignView;
}) {
  const gt = useGT();
  const { data, layer, models, design } = props;
  // What was typed comes back with the external tool.
  const [typed, setTyped] = useState<string | null>(null);
  const own = {
    mode: data.policy.layers[layer].uiDesign ?? null,
    prompt: data.policy.layers[layer].uiDesignPrompt ?? null,
  };
  const inherited = inheritedDesign(data, layer);
  const isOff = !models.canWrite || !design.canChange;

  const change = (mode: DesignMode, prompt: string | null) => {
    const isInherited = own.mode === null && mode === inherited.mode;
    const next = {
      mode: isInherited ? null : mode,
      prompt: prompt === own.prompt || prompt !== inherited.prompt ? prompt : null,
    };
    models.change((now) => changeDesign(now, data, layer, next));
  };

  return (
    <>
      <div data-yoyo="role design">
        <span>
          <T>Design method</T>
        </span>
        <Segmented
          label={gt`Design method`}
          options={[
            { value: "dual-model", content: <T>Compare two models</T> },
            { value: "external-handoff", content: <T>Use an external tool</T> },
          ]}
          chosen={design.mode === "unknown" ? null : design.mode}
          isDisabled={isOff}
          onChoose={(mode: DesignMode) =>
            change(mode, mode === "dual-model" ? own.prompt : (typed ?? own.prompt))
          }
        />
      </div>
      {design.canChange ? null : (
        <p data-yoyo="design-note">
          <T>The design method can't be read right now.</T>
        </p>
      )}
      {design.mode === "external-handoff" ? (
        <>
          <p data-yoyo="design-note">
            <T>You get a prompt to copy. When the design is final, come back with it.</T>
          </p>
          <div data-yoyo="say">
            <textarea
              rows={1}
              aria-label={gt`Additional request`}
              placeholder={gt`Anything to add to the prompt? Optional`}
              maxLength={PROMPT_LIMIT}
              disabled={isOff}
              value={design.prompt}
              onChange={(event) => {
                setTyped(event.target.value);
                change("external-handoff", event.target.value);
              }}
            />
          </div>
        </>
      ) : null}
      {design.isOwn && layer !== "global" ? (
        <div data-yoyo="design-note">
          <YoyoButton
            look="text"
            disabled={isOff}
            onClick={() => {
              setTyped(null);
              models.change((now) => changeDesign(now, data, layer, { mode: null, prompt: null }));
            }}
          >
            <T>Use inherited</T>
          </YoyoButton>
        </div>
      ) : null}
    </>
  );
}
