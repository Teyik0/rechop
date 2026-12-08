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

interface Problem {
  detail?: string;
  details?: {
    problems?: { detail: string }[];
    subErrors?: { message: string }[];
  };
  title?: string;
}

export const problemLines = ({ detail, details, title }: Problem) =>
  details?.problems?.map((problem) => problem.detail) ??
  details?.subErrors?.map((sub) => sub.message) ?? [
    detail ?? title ?? "Something went wrong. Try again.",
  ];

export const toastProblem = (problem: Problem) =>
  toast.error(problemLines(problem).join("\n"));
