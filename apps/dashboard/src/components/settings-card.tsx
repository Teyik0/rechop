import type { ReactNode } from "react";

export function SettingsCard({
  action,
  children,
  className = "",
  description,
  footer,
  title,
}: {
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  description?: ReactNode;
  footer?: ReactNode;
  title: string;
}) {
  return (
    <section
      className={`bg-card flex flex-col overflow-hidden rounded-xl border ${className}`}
    >
      <div className="flex items-start gap-3 p-4">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description ? (
            <p className="text-muted-foreground text-xs text-pretty">
              {description}
            </p>
          ) : null}
        </div>
        {action}
      </div>
      <div className="flex-1">{children}</div>
      {footer ? (
        <div className="bg-muted/40 text-muted-foreground flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-xs">
          {footer}
        </div>
      ) : null}
    </section>
  );
}
