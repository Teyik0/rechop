const TONE = {
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
} as const;

export function Stats({
  items,
}: {
  items: {
    label: string;
    value: string;
    hint?: string;
    tone?: keyof typeof TONE;
    trend?: number[];
  }[];
}) {
  return (
    <dl className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-xl border md:grid-cols-4">
      {items.map(({ label, value, hint, tone, trend }) => (
        <div className="bg-card px-4 py-3" key={label}>
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="mt-0.5 flex items-baseline gap-1.5 text-xl font-semibold tracking-tight tabular-nums">
            {value}
            {hint ? (
              <span
                className={`text-xs font-normal ${tone ? TONE[tone] : "text-muted-foreground"}`}
              >
                {hint}
              </span>
            ) : null}
            {trend ? <Trend values={trend} /> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Trend({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const points = values.map(
    (value, i) =>
      `${(i / Math.max(values.length - 1, 1)) * 64},${26 - (value / max) * 24}`,
  );
  return (
    <svg
      aria-hidden="true"
      className="text-chart-1 ml-auto hidden h-7 w-16 shrink-0 self-end overflow-visible xl:block"
      viewBox="0 0 64 28"
    >
      <polyline
        fill="none"
        points={points.join(" ")}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      />
    </svg>
  );
}
