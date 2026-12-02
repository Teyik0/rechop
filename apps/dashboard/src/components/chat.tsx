import { Button } from "@spice-world/ui/components/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@spice-world/ui/components/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@spice-world/ui/components/tooltip";
import {
  fetchServerSentEvents,
  localStoragePersistence,
  useChat,
} from "@tanstack/ai-react";
import { Markdown } from "@tanstack/markdown/react";
import {
  ArrowUpIcon,
  MessageCircleIcon,
  SquareIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { createContext, use, useEffect, useMemo, useState } from "react";

import { ChatChart, markdownComponents } from "./chat-chart";

const ChatContext = createContext<{ open: boolean; toggle: () => void }>({
  open: false,
  toggle: () => undefined,
});

const connection = fetchServerSentEvents("/api/chat");

export const chatStorage = localStoragePersistence({ keyPrefix: "chat:" });

const SUGGESTIONS = [
  "Which products are low on stock?",
  "Summarize this week's orders",
  "List paid orders not shipped yet",
];

export function ChatProvider({
  children,
  defaultOpen,
}: {
  children: ReactNode;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const chat = useMemo(
    () => ({ open, toggle: () => setOpen((value) => !value) }),
    [open],
  );

  useEffect(() => {
    cookieStore.set({
      name: "chat_state",
      value: String(open && matchMedia("(min-width: 48rem)").matches),
      path: "/",
      expires: Date.now() + 31_536_000_000,
    });
  }, [open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "j" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return <ChatContext value={chat}>{children}</ChatContext>;
}

export function ChatTrigger() {
  const { open, toggle } = use(ChatContext);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label="Toggle assistant"
            aria-pressed={open}
            className="ml-auto"
            onClick={toggle}
            size="icon-sm"
            variant={open ? "secondary" : "ghost"}
          />
        }
      >
        <MessageCircleIcon />
      </TooltipTrigger>
      <TooltipContent>Assistant (⌘J / Ctrl+J)</TooltipContent>
    </Tooltip>
  );
}

export function ChatPanel({ userId }: { userId: string }) {
  const { open, toggle } = use(ChatContext);
  const { messages, sendMessage, isLoading, error, clear, stop, reload } =
    useChat({ connection, threadId: userId, persistence: chatStorage });

  if (!open) {
    return null;
  }

  const send = (content: string) => {
    if (content.trim() && !isLoading) {
      sendMessage(content.trim());
    }
  };

  return (
    <aside
      aria-label="Assistant"
      className="bg-background fixed inset-0 z-50 flex flex-col md:sticky md:top-2 md:z-auto md:my-2 md:mr-2 md:h-[calc(100svh-1rem)] md:w-96 md:shrink-0 md:rounded-xl md:shadow-sm"
    >
      <header className="flex h-12 shrink-0 items-center gap-1 border-b px-4">
        <h2 className="text-sm font-medium">Assistant</h2>
        <Button
          aria-label="New conversation"
          className="ml-auto"
          disabled={messages.length === 0 || isLoading}
          onClick={clear}
          size="icon-sm"
          variant="ghost"
        >
          <SquarePenIcon />
        </Button>
        <Button
          aria-label="Close assistant"
          onClick={toggle}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </header>

      <div
        aria-live="polite"
        className="flex flex-1 flex-col-reverse overflow-y-auto overscroll-contain"
      >
        <div className="flex flex-col gap-4 p-4 text-sm">
          {messages.length === 0 && (
            <div className="flex flex-col gap-2 pt-8">
              <p className="text-muted-foreground mb-1">
                Ask about orders, products or stock.
              </p>
              {SUGGESTIONS.map((suggestion) => (
                <Button
                  className="h-auto justify-start py-2 text-left whitespace-normal"
                  key={suggestion}
                  onClick={() => send(suggestion)}
                  variant="outline"
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          )}
          {messages.map((message) =>
            message.role === "user" ? (
              <div
                className="bg-muted max-w-[85%] self-end rounded-2xl rounded-br-sm px-3 py-2 whitespace-pre-wrap"
                key={message.id}
              >
                {message.parts.map((part) =>
                  part.type === "text" ? part.content : null,
                )}
              </div>
            ) : (
              <div
                className="flex flex-col gap-2 leading-relaxed"
                key={message.id}
              >
                {message.parts.map((part, index) => {
                  if (part.type === "text") {
                    return (
                      <div
                        className="[&_a]:underline [&_code]:font-mono [&_code]:text-xs [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5"
                        // biome-ignore lint/suspicious/noArrayIndexKey: text parts have no id
                        key={index}
                      >
                        <Markdown components={markdownComponents}>
                          {part.content}
                        </Markdown>
                      </div>
                    );
                  }
                  if (part.type === "tool-call") {
                    if (
                      part.name === "render_chart" &&
                      part.output?.rendered === true
                    ) {
                      return <ChatChart key={part.id} {...part.input} />;
                    }
                    return (
                      <span
                        className="text-muted-foreground inline-flex w-fit items-center gap-1.5 rounded-md border px-1.5 py-0.5 font-mono text-xs"
                        key={part.id}
                      >
                        <span
                          aria-hidden="true"
                          className={`size-1.5 rounded-full ${part.output === undefined ? "bg-warning animate-pulse" : "bg-success"}`}
                        />
                        {part.name}
                      </span>
                    );
                  }
                  return null;
                })}
              </div>
            ),
          )}
          {error ? (
            <p className="text-destructive" role="alert">
              {error.message}{" "}
              <button
                className="font-medium underline"
                onClick={reload}
                type="button"
              >
                Retry
              </button>
            </p>
          ) : null}
        </div>
      </div>

      <form
        className="p-2 pt-0"
        onSubmit={(event) => {
          event.preventDefault();
          if (isLoading) {
            return;
          }
          const form = event.currentTarget;
          send(String(new FormData(form).get("message")));
          form.reset();
        }}
      >
        <InputGroup>
          <InputGroupTextarea
            aria-label="Message"
            className="max-h-40"
            name="message"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                toggle();
              }
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="Ask the assistant…"
          />
          <InputGroupAddon align="block-end">
            <span className="text-muted-foreground text-xs">
              Stored on this device only
            </span>
            {isLoading ? (
              <InputGroupButton
                aria-label="Stop"
                className="ml-auto"
                onClick={stop}
                size="icon-xs"
                variant="secondary"
              >
                <SquareIcon />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                aria-label="Send"
                className="ml-auto"
                size="icon-xs"
                type="submit"
                variant="default"
              >
                <ArrowUpIcon />
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </aside>
  );
}
