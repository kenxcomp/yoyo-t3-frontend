import { MODEL_LAYERS, type ModelLayer } from "@t3tools/yoyo-link/models";
import { T, useGT } from "gt-react";
import { useId, useRef, useState } from "react";

import { Popover } from "../../components/ui/popover";
import { availableLayers, type ShownPlace } from "../target/target";
import { type Dot, Dots, glyphDots } from "../ui/dots";
import { RadioGroup } from "../ui/RadioGroup";
import { useElementWidth } from "../ui/useElementWidth";
import { YoyoPopup } from "../ui/YoyoPopover";
import { useLayerName } from "./modelCopy";

const HEIGHT = 34;
const LINE = 17;
const PITCH = 8;

/** The line through the four layers. It is dark up to the shown one, which inherits from there. */
function railDots(
  width: number,
  current: number,
  /** Layers with changes that are not saved. */
  open: ReadonlySet<number>,
): ReadonlyArray<Dot> {
  const at = (index: number) => width / 8 + (width / 4) * index;
  const dots: Dot[] = [];
  for (let x = at(0); x <= at(MODEL_LAYERS.length - 1) + 1; x += PITCH) {
    const isIn = x <= at(current);
    dots.push({ x, y: LINE, r: isIn ? 1.7 : 1.3, tone: isIn ? "ink" : "faint" });
  }
  for (const index of MODEL_LAYERS.keys()) {
    dots.push(
      ...glyphDots({
        kind: index <= current ? "ask" : "idle",
        x: at(index),
        y: LINE,
        pitch: 4,
        r: 1.5,
        tone: open.has(index) ? "signal" : index <= current ? "ink" : "soft",
      }),
    );
  }
  return dots;
}

/** Where a setting applies. A layer inherits what it does not set from the ones on its left. */
export function LayerRail(props: {
  readonly shown: ShownPlace;
  readonly layer: ModelLayer;
  readonly isReading: boolean;
  readonly sizeOf: (layer: ModelLayer) => number;
  readonly choose: (layer: ModelLayer, task: string | null) => void;
}) {
  const gt = useGT();
  const id = useId();
  const layerName = useLayerName();
  const rail = useRef<HTMLDivElement>(null);
  const [measure, width] = useElementWidth();
  const [isAsking, setAsking] = useState(false);
  const { shown, layer, choose } = props;
  const { conversation, group, taskId } = shown;
  const tasks = group?.tasks ?? [];
  const available = availableLayers(shown);
  const current = MODEL_LAYERS.indexOf(layer);
  const open = new Set(
    MODEL_LAYERS.flatMap((of, index) => (of !== layer && props.sizeOf(of) > 0 ? [index] : [])),
  );

  const isOff = (of: ModelLayer) =>
    !available.includes(of) && !(of === "task" && conversation !== null && tasks.length > 0);
  const noteOf = (of: ModelLayer): string => {
    switch (of) {
      case "global":
        return gt({ context: "where a setting applies" })`All projects`;
      case "project":
        return shown.project.name;
      case "thread":
        if (isOff(of)) return gt`Choose a conversation first`;
        return group?.name ?? gt({ context: "where a setting applies" })`This conversation`;
      case "task":
        if (conversation === null) return gt`Choose a conversation first`;
        if (isOff(of)) return gt`This conversation has no open task.`;
        return (
          tasks.find((task) => task.taskId === taskId)?.title ??
          (tasks.length === 1 ? tasks[0]?.title : undefined) ??
          gt`${{ count: tasks.length }} tasks`
        );
    }
  };
  const taskRadio = () =>
    rail.current?.querySelector<HTMLElement>('[role="radio"]:last-of-type') ?? null;

  return (
    <div ref={rail} data-yoyo="rail-place">
      <div ref={measure}>
        <RadioGroup
          label={gt`Where it applies`}
          look="rail"
          chosen={layer}
          options={MODEL_LAYERS.map((of, index) => ({
            value: of,
            name: layerName(of),
            describedBy: `${id}-${of}`,
            isDisabled: isOff(of),
            opensMore: of === "task" && tasks.length > 1,
            style: { left: `${12.5 + 25 * index}%` },
            content: (
              <>
                {layerName(of)}
                <small id={`${id}-${of}`} data-reason={isOff(of) ? "" : undefined}>
                  {noteOf(of)}
                </small>
              </>
            ),
          }))}
          onChoose={(next) => {
            if (next === "task" && tasks.length > 1) setAsking(true);
            else choose(next, next === "task" ? (taskId ?? tasks[0]?.taskId ?? null) : taskId);
          }}
        >
          <span data-yoyo="knob glass" style={{ left: `${12.5 + 25 * current}%` }} />
          {width > 0 ? (
            <Dots
              width={width}
              height={HEIGHT}
              dots={railDots(width, current, open)}
              label={props.isReading ? gt`Connecting` : undefined}
            />
          ) : null}
        </RadioGroup>
      </div>
      <Popover open={isAsking} onOpenChange={setAsking}>
        <YoyoPopup title={<T>Which task?</T>} anchor={taskRadio}>
          {tasks.map((task) => (
            <button
              key={task.taskId}
              type="button"
              data-yoyo="choice"
              data-plain=""
              aria-current={layer === "task" && task.taskId === taskId ? "true" : undefined}
              onClick={() => {
                setAsking(false);
                choose("task", task.taskId);
              }}
            >
              {task.title}
            </button>
          ))}
        </YoyoPopup>
      </Popover>
    </div>
  );
}

const NO_LAYERS: ReadonlySet<number> = new Set();

/** The drawing of a page without settings. */
export function QuietRail() {
  const [measure, width] = useElementWidth();
  return (
    <div ref={measure} data-yoyo="quiet-rail">
      {width > 0 ? (
        <Dots width={width} height={HEIGHT} dots={railDots(width, -1, NO_LAYERS)} />
      ) : null}
    </div>
  );
}
