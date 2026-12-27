import type { UIMessage } from "@tanstack/ai/client";
import { useEffect, useState } from "react";

import type { Draft } from "./chat-draft";
import { hasAnswer, messageOf, redoable } from "./chat-draft";

export interface Outgoing extends Draft {
  key: string;
  replaces?: string;
}

interface Replaced {
  message?: Outgoing;
  messages: readonly UIMessage[];
}

const keepWaiting = (event: BeforeUnloadEvent) => event.preventDefault();

const outgoing = (draft: Draft, replaces?: string): Outgoing => ({
  ...draft,
  key: crypto.randomUUID(),
  replaces,
});

export function useOutbox({
  busy,
  failed,
  messages,
  reload,
  sendMessage,
  setMessages,
}: {
  busy: boolean;
  failed: boolean;
  messages: readonly UIMessage[];
  reload: () => Promise<unknown>;
  sendMessage: (message: ReturnType<typeof messageOf>) => Promise<unknown>;
  setMessages: (messages: UIMessage[]) => void;
}) {
  const [waiting, setWaiting] = useState<Outgoing[]>([]);
  const [paused, setPaused] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [replaced, setReplaced] = useState<Replaced | null>(null);
  const idle = !(busy || delivering);

  const restore = ({ message, messages: previous }: Replaced) => {
    setReplaced(null);
    setMessages([...previous]);
    if (message) {
      setWaiting((current) => [message, ...current]);
      setPaused(true);
    }
  };

  const deliver = async ([next, ...rest]: Outgoing[]) => {
    if (!next) {
      return;
    }
    const redone = next.replaces && redoable(messages) === next.replaces;
    setPaused(false);
    setDelivering(true);
    setWaiting(rest);
    try {
      if (redone) {
        setReplaced({ message: next, messages });
        setMessages(
          messages.slice(
            0,
            messages.findIndex(({ id }) => id === next.replaces),
          ),
        );
      }
      await sendMessage(messageOf(next));
    } catch (error) {
      console.warn("The message could not leave", error);
      restore({ message: next, messages });
    }
    setDelivering(false);
  };

  const again = async () => {
    setDelivering(true);
    setReplaced({ messages });
    try {
      await reload();
    } catch (error) {
      console.warn("The answer could not be asked again", error);
    }
    setDelivering(false);
  };

  const leaving = idle && !(failed || paused || replaced) && waiting.length > 0;
  useEffect(() => {
    if (idle && replaced) {
      if (hasAnswer(messages)) {
        setReplaced(null);
      } else {
        restore(replaced);
      }
    }
    if (leaving) {
      deliver(waiting);
    }
  });

  const holding = waiting.length > 0;
  useEffect(() => {
    if (holding) {
      window.addEventListener("beforeunload", keepWaiting);
      return () => window.removeEventListener("beforeunload", keepWaiting);
    }
  }, [holding]);

  return {
    again,
    held: idle && (failed || paused) && holding,
    idle,
    waiting,
    pause: () => setPaused(true),
    release: () => deliver(waiting),
    remove: (removed: string) =>
      setWaiting((current) => current.filter(({ key }) => key !== removed)),
    restart: () => {
      setPaused(true);
      setReplaced(null);
    },
    send: (draft: Draft, replaces?: string) => {
      const next = outgoing(draft, replaces);
      if (idle) {
        deliver([...waiting, next]);
      } else {
        setPaused(false);
        setWaiting([...waiting, next]);
      }
    },
  };
}
