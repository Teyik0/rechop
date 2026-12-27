import { Button } from "@rechop/ui/components/button";
import { CopyIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { m } from "../paraglide/messages";

export function Copyable({
  children,
  value,
}: {
  children: ReactNode;
  value: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      {children}
      <Button
        aria-label={m.common_copy({ value })}
        className="shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast.success(m.common_copied());
          } catch {
            toast.error(m.common_copy_failed());
          }
        }}
        size="icon-xs"
        variant="ghost"
      >
        <CopyIcon />
      </Button>
    </div>
  );
}
