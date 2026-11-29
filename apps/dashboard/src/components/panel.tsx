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
      <div className="flex h-12 items-center gap-2 border-b px-4">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
