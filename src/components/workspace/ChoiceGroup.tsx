import React, { useId, useRef } from "react";

/** A single-choice row of buttons that behaves as a radio group for keyboard and screen reader users. */
export function ChoiceGroup<T extends string>({ label, options, value, onChange, dot }: {
  label: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  /** Class prefix for a colored dot before each choice. */
  dot?: string;
}) {
  const labelId = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (event: React.KeyboardEvent, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onChange(options[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div className="task-field">
      <span id={labelId} className="task-label">{label}</span>
      <div role="radiogroup" aria-labelledby={labelId} className="task-choice">
        {options.map((option, index) => (
          <button
            key={option.id}
            ref={(node) => { refs.current[index] = node; }}
            type="button"
            role="radio"
            aria-checked={value === option.id}
            tabIndex={value === option.id ? 0 : -1}
            onClick={() => onChange(option.id)}
            onKeyDown={(event) => move(event, index)}
          >
            {dot && <span aria-hidden="true" className={`task-dot ${dot}-${option.id}`} />}
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
