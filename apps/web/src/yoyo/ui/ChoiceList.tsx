import { type KeyboardEvent, useId } from "react";

interface Choice {
  readonly value: number;
  readonly text: string;
  /** A short remark at the right. */
  readonly note?: string | undefined;
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** One answer of several. The arrow keys move the choice, as in every group of radio buttons. */
export function ChoiceList(props: {
  readonly label: string;
  readonly choices: ReadonlyArray<Choice>;
  readonly chosen: number | null;
  readonly onChoose: (value: number) => void;
}) {
  const id = useId();
  const { choices } = props;
  const at = choices.findIndex(({ value }) => value === props.chosen);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[event.key];
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const from = radios.findIndex((radio) => radio === document.activeElement);
    if (step === undefined || from < 0) return;
    event.preventDefault();
    const next = (from + step + choices.length) % choices.length;
    radios[next]?.focus();
    const choice = choices[next];
    if (choice !== undefined) props.onChoose(choice.value);
  };
  return (
    <div role="radiogroup" aria-label={props.label} onKeyDown={move}>
      {choices.map(({ value, text, note }, index) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={index === at}
          aria-labelledby={`${id}-${value}`}
          aria-describedby={note === undefined ? undefined : `${id}-${value}-note`}
          tabIndex={index === Math.max(at, 0) ? 0 : -1}
          data-yoyo="choice"
          onClick={() => props.onChoose(value)}
        >
          <span data-yoyo="choice-dot" />
          <span id={`${id}-${value}`}>{text}</span>
          {note === undefined ? null : <small id={`${id}-${value}-note`}>{note}</small>}
        </button>
      ))}
    </div>
  );
}
