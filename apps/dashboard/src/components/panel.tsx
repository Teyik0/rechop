import type { ReactNode } from "react";

export function Panel({
  action,
  children,
  className = "",
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  title: string;
}) {
  return (
    <section
      className={`bg-card overflow-hidden rounded-xl border ${className}`}
    >
      <h2 className="flex h-12 items-center gap-2 border-b px-4 text-sm font-semibold">
        {title}
        {action}
      </h2>
      {children}
    </section>
  );
}
