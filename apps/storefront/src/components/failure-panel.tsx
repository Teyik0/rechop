import type { ReactNode } from "react";

export function FailurePanel({
  actions,
  detail,
  eyebrow,
  title,
}: {
  actions: ReactNode;
  detail: string;
  eyebrow: string;
  title: string;
}) {
  return (
    <section
      aria-labelledby="echec"
      className="px-gutter pt-30 md:pt-36"
      data-header="ink"
    >
      <div className="fog grid gap-4 bg-(image:--spot-cat) px-6 py-14 md:px-12 md:py-20">
        <p className="text-label uppercase opacity-80">{eyebrow}</p>
        <h1
          className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
          id="echec"
        >
          {title}
        </h1>
        <p className="text-ink/80 max-w-[48ch]">{detail}</p>
        <div className="flex flex-wrap gap-3 pt-2">{actions}</div>
      </div>
    </section>
  );
}
