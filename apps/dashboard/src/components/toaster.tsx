import type { CSSProperties } from "react";
import { toast, Toaster as Sonner } from "sonner";

import type { Problem } from "../lib/refusals";
import { REFUSALS } from "../lib/refusals";
import { m } from "../paraglide/messages";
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

export const problemLines = (problem: Problem): string[] => {
  const { code = "", detail, details, message, title } = problem;
  const refusal = REFUSALS[code];
  if (refusal) {
    return [refusal(problem)];
  }
  const nested = details?.problems ?? details?.subErrors;
  return nested
    ? [...new Set(nested.flatMap(problemLines))]
    : [detail ?? message ?? title ?? m.refusal_unknown()];
};

export const toastProblem = (problem: Problem) =>
  toast.error(problemLines(problem).join("\n"));
