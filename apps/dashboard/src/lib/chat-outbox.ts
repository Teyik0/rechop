import type { UIMessage } from "@tanstack/ai/client";
import { useEffect, useState } from "react";

import type { Draft } from "./chat-draft";
import { messageOf } from "./chat-draft";

export interface Outgoing extends Draft {
  key: string;
  replaces?: string;
}

const before = (messages: readonly UIMessage[], replaced: string) => {
  const index = messages.findLastIndex(({ role }) => role === "user");
  return messages[index]?.id === replaced ? messages.slice(0, index) : null;
};

export function useOutbox({
  busy,
  failed,
  messages,
  sendMessage,
  setMessages,
}: {
  busy: boolean;
  failed: boolean;
  messages: readonly UIMessage[];
  sendMessage: (message: ReturnType<typeof messageOf>) => Promise<unknown>;
  setMessages: (messages: UIMessage[]) => void;
}) {
  const [waiting, setWaiting] = useState<Outgoing[]>([]);
  const [paused, setPaused] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const idle = !(busy || delivering);

  const deliver = async ([next, ...rest]: Outgoing[]) => {
    if (!next) {
      return;
    }
    setPaused(false);
    setDelivering(true);
    setWaiting(rest);
    try {
      const kept = next.replaces ? before(messages, next.replaces) : null;
      if (kept) {
        setMessages(kept);
      }
      await sendMessage(messageOf(next));
    } catch (error) {
      console.warn("The message could not leave", error);
      setWaiting((current) => [next, ...current]);
      setPaused(true);
    }
    setDelivering(false);
  };

  const leaving = idle && !failed && !paused && waiting.length > 0;
  useEffect(() => {
    if (leaving) {
      deliver(waiting);
    }
  });

  return {
    held: idle && (failed || paused) && waiting.length > 0,
    idle,
    waiting,
    pause: () => setPaused(true),
    release: () => deliver(waiting),
    remove: (removed: string) =>
      setWaiting((current) => current.filter(({ key }) => key !== removed)),
    send: (draft: Draft, replaces?: string) => {
      const next = { ...draft, key: crypto.randomUUID(), replaces };
      if (idle) {
        deliver([...waiting, next]);
      } else {
        setPaused(false);
        setWaiting([...waiting, next]);
      }
    },
  };
}
