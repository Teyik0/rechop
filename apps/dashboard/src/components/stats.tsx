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
  }[];
}) {
  return (
    <dl className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-xl border md:grid-cols-4">
      {items.map(({ label, value, hint, tone }) => (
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
          </dd>
        </div>
      ))}
    </dl>
  );
}
