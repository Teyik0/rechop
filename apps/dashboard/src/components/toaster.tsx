import type { CSSProperties } from "react";
import { toast, Toaster as Sonner } from "sonner";

import { useTheme } from "./theme";

export function Toaster() {
  const { theme } = useTheme();
  return (
    <Sonner
      position="bottom-right"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as CSSProperties
      }
      theme={theme}
    />
  );
}

export const toastProblem = ({
  detail,
  title,
}: {
  detail?: string;
  title?: string;
}) => toast.error(detail ?? title ?? "Something went wrong. Try again.");
