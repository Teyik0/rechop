import { MinusIcon, PlusIcon } from "lucide-react";

import { m } from "../paraglide/messages";

const step =
  "grid w-10 place-items-center not-disabled:hover:bg-ink/6 disabled:opacity-40";

export function Quantity({
  disabled,
  label,
  max = 99,
  min = 1,
  onChange,
  value,
}: {
  disabled?: boolean;
  label: string;
  max?: number;
  min?: number;
  onChange: (quantity: number) => void;
  value: number;
}) {
  return (
    <div
      aria-label={m.catalog_quantity_of({ name: label })}
      className="border-ink/24 inline-flex h-11 items-stretch border bg-white"
      role="group"
    >
      <button
        aria-label={m.catalog_quantity_decrease()}
        className={step}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
        type="button"
      >
        <MinusIcon aria-hidden="true" className="size-3.5" />
      </button>
      <output
        aria-live="polite"
        className="grid min-w-8 place-items-center tabular-nums"
      >
        {value}
      </output>
      <button
        aria-label={m.catalog_quantity_increase()}
        className={step}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
        type="button"
      >
        <PlusIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}
