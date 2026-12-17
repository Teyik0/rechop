import { Button } from "@rechop/ui/components/button";
import { CopyIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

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
        aria-label={`Copy ${value}`}
        className="shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast.success("Copied to clipboard.");
          } catch {
            toast.error("Couldn’t copy to the clipboard.");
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
