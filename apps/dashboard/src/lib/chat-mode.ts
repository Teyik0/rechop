import { asksAnyway } from "@rechop/server/modules/mcp/approvals";
import { useEffect, useState, useSyncExternalStore } from "react";

export type ChatMode = "ask" | "auto";

const watchers = new Set<() => void>();

const keyOf = (userId: string) => `chat-mode:${userId}`;

const watch = (notify: () => void) => {
  watchers.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    watchers.delete(notify);
    window.removeEventListener("storage", notify);
  };
};

const save = (userId: string, mode: ChatMode) => {
  localStorage.setItem(keyOf(userId), mode);
  for (const notify of watchers) {
    notify();
  }
};

export const useChatMode = (userId: string) => {
  const mode = useSyncExternalStore<ChatMode>(
    watch,
    () => (localStorage.getItem(keyOf(userId)) === "auto" ? "auto" : "ask"),
    () => "ask",
  );
  return [mode, (picked: ChatMode) => save(userId, picked)] as const;
};

interface Asked {
  clearResolution: () => void;
  id: string;
  originalArgs?: unknown;
  resolveInterrupt: (approved: boolean) => void;
  status: string;
  toolName: string;
}

export type Decisions = Record<string, boolean | undefined>;

export function useDecisions<Approval extends Asked>(
  approvals: Approval[],
  {
    readWeb,
    running,
    userId,
  }: { readWeb: boolean; running: boolean; userId: string },
) {
  const [mode, pick] = useChatMode(userId);
  const [decisions, setDecisions] = useState<Decisions>({});
  const [startedHere, setStartedHere] = useState(false);
  if (running && !startedHere) {
    setStartedHere(true);
  }
  const alone = mode === "auto" && startedHere && !readWeb;
  const runsAlone = ({ id, originalArgs, toolName }: Approval) =>
    alone && decisions[id] !== false && !asksAnyway(toolName, originalArgs);
  const decide = (approval: Approval, approved?: boolean) => {
    setDecisions((current) => ({ ...current, [approval.id]: approved }));
    if (approved === undefined) {
      approval.clearResolution();
    } else {
      approval.resolveInterrupt(approved);
    }
  };
  const toApply = approvals.filter(
    (approval) =>
      approval.status === "pending" &&
      !(approval.id in decisions) &&
      runsAlone(approval),
  );
  useEffect(() => {
    for (const approval of toApply) {
      decide(approval, true);
    }
  });
  const waiting = approvals.some(
    (approval) =>
      !runsAlone(approval) ||
      approval.status === "error" ||
      (approval.id in decisions && approval.status === "pending"),
  );
  return {
    decide,
    decisions,
    mode,
    setMode: (picked: ChatMode) => {
      pick(picked);
      setStartedHere(true);
      setDecisions((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([, approved]) => approved !== undefined,
          ),
        ),
      );
    },
    shown: waiting ? approvals : [],
  };
}
