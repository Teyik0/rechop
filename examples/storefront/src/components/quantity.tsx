import { useShop } from "../lib/shop";

export function Quantity({
  label,
  max,
  min = 1,
  onChange,
  value,
}: {
  label: string;
  max?: number;
  min?: number;
  onChange: (value: number) => void;
  value: number;
}) {
  const { texts } = useShop();
  return (
    <div className="border-line bg-card inline-flex h-11 items-center rounded-(--radius-box) border">
      <button
        aria-label={`${texts.less}, ${label}`}
        className="h-full w-10 text-lg disabled:opacity-40"
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
        type="button"
      >
        −
      </button>
      <output aria-label={label} className="min-w-8 text-center tabular-nums">
        {value}
      </output>
      <button
        aria-label={`${texts.more}, ${label}`}
        className="h-full w-10 text-lg disabled:opacity-40"
        disabled={max !== undefined && value >= max}
        onClick={() => onChange(value + 1)}
        type="button"
      >
        +
      </button>
    </div>
  );
}
