import type { CSSProperties, KeyboardEvent, ReactNode } from "react";

export interface RadioOption<Value extends string> {
  readonly value: Value;
  readonly content: ReactNode;
  /** The accessible name, if `content` is not enough. */
  readonly name?: string | undefined;
  /** The ID of an element that says more. */
  readonly describedBy?: string | undefined;
  readonly isDisabled?: boolean | undefined;
  /** A click counts also while it is the chosen one. */
  readonly opensMore?: boolean | undefined;
  readonly style?: CSSProperties | undefined;
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** Buttons of which one is chosen. The arrow keys move the choice and the focus. */
export function RadioGroup<Value extends string>(props: {
  readonly label: string;
  /** `data-yoyo` of the group and of each radio button. */
  readonly look: string;
  readonly optionLook?: string;
  readonly options: ReadonlyArray<RadioOption<Value>>;
  readonly chosen: Value | null;
  readonly onChoose: (value: Value) => void;
  readonly isDisabled?: boolean;
  /** A drawing behind the buttons. */
  readonly children?: ReactNode;
}) {
  const { options, chosen } = props;
  const isOff = (option: RadioOption<Value>) =>
    props.isDisabled === true || option.isDisabled === true;
  const stop =
    options.find((option) => option.value === chosen && !isOff(option)) ??
    options.find((option) => !isOff(option));
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[event.key];
    const radios = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
    ];
    const from = radios.findIndex((radio) => radio === document.activeElement);
    if (step === undefined || from < 0) return;
    event.preventDefault();
    const next = radios[(from + step + radios.length) % radios.length];
    next?.focus();
    next?.click();
  };
  return (
    <div role="radiogroup" aria-label={props.label} data-yoyo={props.look} onKeyDown={move}>
      {props.children}
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === chosen}
          aria-label={option.name}
          aria-describedby={option.describedBy}
          tabIndex={option === stop ? 0 : -1}
          disabled={isOff(option)}
          data-yoyo={props.optionLook}
          style={option.style}
          onClick={() => {
            if (option.value !== chosen || option.opensMore === true) {
              props.onChoose(option.value);
            }
          }}
        >
          {option.content}
        </button>
      ))}
    </div>
  );
}

/** A few short answers side by side. */
export function Segmented<Value extends string>(
  props: Omit<Parameters<typeof RadioGroup<Value>>[0], "look" | "optionLook" | "children"> & {
    /** Takes the whole width. */
    readonly isWide?: boolean;
  },
) {
  const { isWide, ...group } = props;
  return <RadioGroup {...group} look={isWide === true ? "segmented wide" : "segmented"} />;
}
