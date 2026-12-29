import type { ModelChoice } from "@t3tools/yoyo-link/models";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { providerName } from "../models/modelCopy";
import { isSelectable } from "../models/routes";
import { YoyoButton } from "../ui/YoyoButton";
import { modelKey } from "./retryMemory";
import type { Model, Picks } from "./picks";

/** Every other model of the catalog. A picked one moves up to the others. */
export function MoreModels(props: {
  readonly catalog: ReadonlyArray<ModelChoice>;
  readonly shown: ReadonlyArray<Model>;
  readonly picks: Picks;
  /** There are no other models on the page. */
  readonly isAlone: boolean;
}) {
  const gt = useGT();
  const { catalog, shown, picks } = props;
  const [isWanted, setWanted] = useState(false);
  const [filter, setFilter] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const shownKeys = new Set(shown.map(modelKey));
  const others = catalog.filter((choice) => !shownKeys.has(modelKey(choice)));
  if (others.length === 0 && filter === "") return null;
  const isOpen = isWanted || props.isAlone;
  const wanted = filter.trim().toLocaleLowerCase();
  const found = others.filter(({ provider, model, label }) =>
    [label, model, providerName(provider)].some((text) =>
      text.toLocaleLowerCase().includes(wanted),
    ),
  );
  const providers = [...new Set(found.map(({ provider }) => provider))];
  return (
    <div data-yoyo="more-models">
      {props.isAlone ? null : (
        <YoyoButton look="text" aria-expanded={isOpen} onClick={() => setWanted(!isOpen)}>
          <T>More models</T>
        </YoyoButton>
      )}
      {isOpen ? (
        <>
          <div data-yoyo="dialog-field dialog-search">
            <input
              ref={field}
              aria-label={gt`Filter`}
              placeholder={gt`Filter`}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          {providers.map((provider) => (
            <section key={provider} aria-label={providerName(provider)}>
              <h2 data-yoyo="dialog-caption">{providerName(provider)}</h2>
              {found
                .filter((choice) => choice.provider === provider)
                .map((choice) => (
                  <button
                    key={modelKey(choice)}
                    type="button"
                    role="checkbox"
                    aria-checked={false}
                    disabled={picks.isFull || !isSelectable(choice)}
                    data-yoyo="choice"
                    onClick={() => {
                      // The first pick ends `isAlone`, and the list must not close under the pointer.
                      setWanted(true);
                      picks.toggle({ ...choice, label: choice.label || choice.model });
                      // The row goes up to the others, and the user can go on with the next one.
                      field.current?.focus({ preventScroll: true });
                    }}
                  >
                    <span data-yoyo="choice-dot" data-square="" />
                    <span>{choice.label || choice.model}</span>
                    <NotSelectable access={choice.access} />
                  </button>
                ))}
            </section>
          ))}
        </>
      ) : null}
    </div>
  );
}

/** Why the owner takes no such model. */
export function NotSelectable({ access }: Pick<ModelChoice, "access">) {
  if (access === "unauthorized") {
    return (
      <small>
        <T>Not included in your plan</T>
      </small>
    );
  }
  return access === "temporary" ? (
    <small>
      <T>Only for a short time</T>
    </small>
  ) : null;
}
