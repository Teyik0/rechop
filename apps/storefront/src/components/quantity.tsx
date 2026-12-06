import { MinusIcon, PlusIcon } from "lucide-react";

const step =
  "grid w-10 place-items-center not-disabled:hover:bg-ink/6 disabled:opacity-40";

export function Quantity({
  disabled,
  label,
  onChange,
  value,
}: {
  disabled?: boolean;
  label: string;
  onChange: (quantity: number) => void;
  value: number;
}) {
  return (
    <div
      aria-label={`Quantité de ${label}`}
      className="border-ink/24 inline-flex h-11 items-stretch border bg-white"
      role="group"
    >
      <button
        aria-label="Diminuer la quantité"
        className={step}
        disabled={disabled || value <= 1}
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
        aria-label="Augmenter la quantité"
        className={step}
        disabled={disabled || value >= 99}
        onClick={() => onChange(value + 1)}
        type="button"
      >
        <PlusIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}
