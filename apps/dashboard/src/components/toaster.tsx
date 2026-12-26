import type { CSSProperties } from "react";
import { toast, Toaster as Sonner } from "sonner";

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

interface Problem {
  code?: string;
  detail?: string;
  details?: {
    problems?: { detail: string }[];
    subErrors?: { message: string }[];
    urls?: string[];
  };
  title?: string;
}

export const problemLines = ({
  code = "",
  detail,
  details,
  title,
}: Problem) => {
  const refusal = REFUSALS[code];
  if (refusal) {
    return [refusal()];
  }
  return (
    details?.problems?.map((problem) => problem.detail) ??
    details?.subErrors?.map((sub) => sub.message) ?? [
      detail ?? title ?? m.refusal_unknown(),
    ]
  );
};

export const toastProblem = (problem: Problem) =>
  toast.error(problemLines(problem).join("\n"));
