import type { UIMessage } from "@tanstack/ai/client";
import { useEffect, useState } from "react";

import type { Draft } from "./chat-draft";
import { hasAnswer, messageOf, redoable } from "./chat-draft";

export interface Outgoing extends Draft {
  key: string;
  organizationId: string;
  replaces?: string;
}

interface Replaced {
  message?: Outgoing;
  messages: readonly UIMessage[];
}

const keepWaiting = (event: BeforeUnloadEvent) => event.preventDefault();

export function useOutbox({
  busy,
  failed,
  messages,
  organizationId,
  reload,
  sendMessage,
  setMessages,
}: {
  busy: boolean;
  failed: boolean;
  messages: readonly UIMessage[];
  organizationId: string;
  reload: () => Promise<unknown>;
  sendMessage: (message: ReturnType<typeof messageOf>) => Promise<unknown>;
  setMessages: (messages: UIMessage[]) => void;
}) {
  const [queued, setQueued] = useState<Outgoing[]>([]);
  const [editing, setEditing] = useState<string>();
  const [paused, setPaused] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [replaced, setReplaced] = useState<Replaced | null>(null);
  const idle = !(busy || delivering);
  const own = (message: Outgoing) => message.organizationId === organizationId;
  const waiting = queued.filter(own);
  const [first] = waiting;
  const blocked = first !== undefined && first.key === editing;

  const restore = ({ message, messages: previous }: Replaced) => {
    setReplaced(null);
    setMessages([...previous]);
    if (message) {
      setQueued((current) => [message, ...current]);
      setPaused(true);
    }
  };

  const deliver = async (next?: Outgoing) => {
    if (!next) {
      return;
    }
    const redone = next.replaces && redoable(messages) === next.replaces;
    setPaused(false);
    setDelivering(true);
    setQueued((current) => current.filter(({ key }) => key !== next.key));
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

  const submit = (updated: Outgoing[], now: boolean) => {
    setPaused(false);
    setQueued(updated);
    if (now) {
      deliver(updated.find(own));
    }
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

  const leaving = idle && !(failed || paused || replaced || blocked);
  useEffect(() => {
    if (idle && replaced) {
      if (hasAnswer(messages)) {
        setReplaced(null);
      } else {
        restore(replaced);
      }
    }
    if (leaving) {
      deliver(first);
    }
  });

  const holding = queued.length > 0;
  useEffect(() => {
    if (holding) {
      window.addEventListener("beforeunload", keepWaiting);
      return () => window.removeEventListener("beforeunload", keepWaiting);
    }
  }, [holding]);

  return {
    again,
    editing,
    held: idle && (failed || paused) && waiting.length > 0,
    idle,
    waiting,
    edit: setEditing,
    pause: () => setPaused(true),
    release: () => deliver(first),
    remove: (removed: string) =>
      setQueued((current) => current.filter(({ key }) => key !== removed)),
    restart: () => {
      setPaused(true);
      setReplaced(null);
    },
    rewrite: (draft: Draft) => {
      setEditing(undefined);
      submit(
        queued.map((message) =>
          message.key === editing
            ? { ...message, ...draft, organizationId }
            : message,
        ),
        idle,
      );
    },
    send: (draft: Draft, replaces?: string) =>
      submit(
        [
          ...queued,
          { ...draft, key: crypto.randomUUID(), organizationId, replaces },
        ],
        idle && !blocked,
      ),
  };
}
