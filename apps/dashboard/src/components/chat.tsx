import {
  RESUMES_PER_MESSAGE,
  SEARCH_WEB,
} from "@rechop/server/modules/mcp/constants";
import * as McpModel from "@rechop/server/modules/mcp/model";
import { pageOf } from "@rechop/server/modules/mcp/page";
import { PLANS } from "@rechop/server/modules/subscriptions/constants";
import * as SubscriptionModel from "@rechop/server/modules/subscriptions/model";
import { Button } from "@rechop/ui/components/button";
import type { AnyFormApi } from "@rechop/ui/components/form";
import { useSelector } from "@rechop/ui/components/form";
import { Sheet, SheetContent } from "@rechop/ui/components/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rechop/ui/components/tooltip";
import { useIsMobile } from "@rechop/ui/hooks/use-mobile";
import { standardSchema } from "@rechop/ui/lib/schema";
import { fetchServerSentEvents, useChat } from "@tanstack/ai-react";
import { toolDefinition } from "@tanstack/ai/client";
import type { AnyClientTool, UIMessage } from "@tanstack/ai/client";
import { Markdown } from "@tanstack/markdown/react";
import { useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import type { UnwrapSchema } from "elysia";
import {
  MessageCircleIcon,
  SparklesIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TObject } from "typebox";
import { Value } from "typebox/value";

import {
  answerEndingAt,
  draftOf,
  EMPTY_DRAFT,
  isCrowded,
  isEmpty,
  redoable,
} from "../lib/chat-draft";
import { useDecisions } from "../lib/chat-mode";
import { useOutbox } from "../lib/chat-outbox";
import type { ChatPhoto, PhotoOf } from "../lib/chat-photos";
import { photoFinder, photosOf } from "../lib/chat-photos";
import { withoutStaleReads } from "../lib/chat-stale";
import { chatStorage, keepChatStored } from "../lib/chat-storage";
import { formatDateTime } from "../lib/format";
import { withoutLocale } from "../lib/links";
import { useDraft } from "../lib/use-draft";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { ToolApprovals } from "./chat-approvals";
import { droppedOn } from "./chat-attachments";
import { ChatChart, markdownComponents } from "./chat-chart";
import { Composer } from "./chat-composer";
import { AnswerActions, UserMessage } from "./chat-messages";
import type { StepState } from "./chat-steps";
import { ChatStep } from "./chat-steps";
import { WaitingMessages } from "./chat-waiting";

const ChatContext = createContext<{
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  tools: AnyClientTool[];
  setTools: Dispatch<SetStateAction<AnyClientTool[]>>;
  starters: Starter[];
  setStarters: Dispatch<SetStateAction<Starter[]>>;
  asked: string | null;
  ask: (prompt: string | null) => void;
  photos: RefObject<ChatPhoto[]>;
  hold: RefObject<() => void>;
}>({
  open: false,
  setOpen: () => undefined,
  tools: [],
  setTools: () => undefined,
  starters: [],
  setStarters: () => undefined,
  asked: null,
  ask: () => undefined,
  photos: { current: [] },
  hold: { current: () => undefined },
});

export interface Starter {
  label: () => string;
  prompt: () => string;
}

export const useAsk = () => use(ChatContext).ask;

export const useHoldMessages = () => {
  const { hold } = use(ChatContext);
  return () => hold.current();
};

const RESTARTS = new Map([
  [413, m.chat_too_long],
  [409, m.chat_holds_buyers],
  [422, m.chat_attachment_refused],
]);
const limitReached = t.Object({
  plan: SubscriptionModel.plan,
  reached: McpModel.chatLimit,
  resetAt: t.String(),
});
const MORE_MESSAGES = {
  FREE: () =>
    m.chat_limit_more_free({
      max: PLANS.MAX.messages,
      pro: PLANS.PRO.messages,
    }),
  PRO: () => m.chat_limit_more_pro({ max: PLANS.MAX.messages }),
  MAX: () => "",
} satisfies Record<SubscriptionModel.plan, () => string>;

const REACHED = {
  MESSAGES: (messages) => m.chat_limit_team({ count: messages }),
  APPROVALS: (messages) =>
    m.chat_limit_approvals({ count: messages * RESUMES_PER_MESSAGE }),
  PLATFORM: () => m.chat_limit_everyone(),
} satisfies Record<McpModel.chatLimit, (messages: number) => string>;

const limitText = ({
  plan,
  reached,
  resetAt,
}: UnwrapSchema<typeof limitReached>) =>
  [
    REACHED[reached](PLANS[plan].messages),
    reached !== "PLATFORM" && MORE_MESSAGES[plan](),
    m.chat_limit_until({ date: formatDateTime(resetAt) }),
  ]
    .filter(Boolean)
    .join(" ");

const refusalOf = async (response: Response) => {
  const restart = RESTARTS.get(response.status);
  if (restart) {
    return restart();
  }
  if (response.status !== 429) {
    return null;
  }
  try {
    const problem: unknown = await response.clone().json();
    return Value.Check(limitReached, problem) ? limitText(problem) : null;
  } catch {
    return null;
  }
};

const fetchChat = async (...request: Parameters<typeof fetch>) => {
  const response = await fetch(...request);
  const message = await refusalOf(response);
  return message
    ? new Response(
        `data: ${JSON.stringify({ type: "RUN_ERROR", message })}\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      )
    : response;
};

const events = fetchServerSentEvents("/api/chat", {
  fetchClient: Object.assign(fetchChat, fetch),
});
const connection: typeof events = {
  ...events,
  connect: (messages, ...run) =>
    events.connect(withoutStaleReads(messages), ...run),
};
const NO_CLEARS: Record<string, string[]> = {};

const DOCKED_FROM = 1280;
const PAST_THE_PATH = /[?#]/u;

const normalizeLegacyChartInput = (input: unknown) => {
  if (typeof input !== "object" || input === null || !("unit" in input)) {
    return input;
  }
  return input.unit === "cents" ? { ...input, unit: "EUR" } : input;
};

const SUGGESTIONS = [
  m.chat_ask_low_stock,
  m.chat_ask_sales,
  m.chat_ask_to_ship,
];

export function ChatProvider({
  children,
  defaultOpen,
}: {
  children: ReactNode;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [tools, setTools] = useState<AnyClientTool[]>([]);
  const [starters, setStarters] = useState<Starter[]>([]);
  const [asked, setAsked] = useState<string | null>(null);
  const photos = useRef<ChatPhoto[]>([]);
  const hold = useRef<() => void>(() => undefined);
  const chat = useMemo(
    () => ({
      open,
      setOpen,
      tools,
      setTools,
      starters,
      setStarters,
      asked,
      ask: (prompt: string | null) => {
        setAsked(prompt);
        if (prompt) {
          setOpen(true);
        }
      },
      photos,
      hold,
    }),
    [open, tools, starters, asked],
  );

  useEffect(() => {
    cookieStore.set({
      name: "chat_state",
      value: String(open && window.innerWidth >= DOCKED_FROM),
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

const asIs = <Fields,>(fields: Fields) => fields;

export function useChatForm<Schema extends TObject>(
  form: AnyFormApi,
  {
    name,
    description,
    starter,
    schema,
    toForm = asIs,
    recap,
    clears = NO_CLEARS,
    enabled = true,
  }: {
    name: string;
    description: string;
    starter: Starter;
    schema: Schema;
    toForm?: (
      fields: Partial<UnwrapSchema<Schema>>,
      photoOf: PhotoOf,
    ) => Record<string, unknown> | Promise<Record<string, unknown>>;
    recap?: () => unknown;
    clears?: Record<string, string[]>;
    enabled?: boolean;
  },
) {
  const { photos, setTools, setStarters } = use(ChatContext);
  const [filled, setFilled] = useState<Record<string, unknown>>({});
  const kept = useSelector(
    form.store,
    (state) =>
      Object.keys(filled).filter((field) =>
        Value.Equal(state.values[field], filled[field]),
      ),
    { compare: Value.Equal },
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const tool = toolDefinition({
      name,
      description,
      inputSchema: standardSchema(
        t.Partial(schema, { additionalProperties: false }),
      ),
    }).client(async (fields) => {
      const mapped = await toForm(
        fields as Partial<UnwrapSchema<Schema>>,
        photoFinder(photos.current),
      );
      const cleared = Object.entries(mapped)
        .filter(
          ([field, value]) => !Value.Equal(form.getFieldValue(field), value),
        )
        .flatMap(([field]) =>
          (clears[field] ?? [])
            .filter((dependent) => !(dependent in mapped))
            .map((dependent) => [dependent, null] as const),
        );
      const changed = Object.fromEntries(
        [...Object.entries(mapped), ...cleared].filter(
          ([field, value]) => !Value.Equal(form.getFieldValue(field), value),
        ),
      );
      for (const [field, value] of Object.entries(changed)) {
        form.setFieldValue(field, value);
      }
      setFilled((previous) => ({ ...previous, ...changed }));
      const result = { filled: Object.keys(changed), form: recap?.() };
      return JSON.parse(JSON.stringify(result));
    });
    setTools((tools) => [...tools, tool]);
    return () => setTools((tools) => tools.filter((other) => other !== tool));
  }, [
    form,
    name,
    description,
    schema,
    toForm,
    recap,
    clears,
    enabled,
    photos,
    setTools,
  ]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    setStarters((starters) => [...starters, starter]);
    return () =>
      setStarters((starters) => starters.filter((other) => other !== starter));
  }, [starter, enabled, setStarters]);

  return new Set(kept);
}

export function AiFilled({ when }: { when: boolean }) {
  return when ? (
    <SparklesIcon
      aria-label={m.chat_filled()}
      className="text-primary motion-safe:animate-in motion-safe:fade-in-0 ml-1.5 size-3.5 shrink-0"
      role="img"
    />
  ) : null;
}

export function ChatTrigger() {
  const { open, setOpen } = use(ChatContext);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={m.chat_toggle()}
            aria-pressed={open}
            className="ml-auto"
            onClick={() => setOpen((value) => !value)}
            size="icon-sm"
            variant={open ? "secondary" : "ghost"}
          />
        }
      >
        <MessageCircleIcon />
      </TooltipTrigger>
      <TooltipContent>{m.chat_shortcut()}</TooltipContent>
    </Tooltip>
  );
}

function ChatStarters({
  starters,
  onStart,
  onAsk,
}: {
  starters: Starter[];
  onStart: (prompt: string) => void;
  onAsk: (prompt: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2 pt-8">
      <p className="text-muted-foreground mb-1">{m.chat_intro()}</p>
      {starters.map(({ label, prompt }) => (
        <Button
          className="h-auto justify-start py-2 text-left whitespace-normal"
          key={label()}
          onClick={() => onStart(prompt())}
          variant="outline"
        >
          <SparklesIcon className="text-primary" /> {label()}{" "}
        </Button>
      ))}
      {SUGGESTIONS.map((suggestion) => suggestion()).map((question) => (
        <Button
          className="h-auto justify-start py-2 text-left whitespace-normal"
          key={question}
          onClick={() => onAsk(question)}
          variant="outline"
        >
          {question}
        </Button>
      ))}
    </div>
  );
}

const pageAt = (href: string) => {
  const [pathname = "/"] = withoutLocale(href).split(PAST_THE_PATH);
  try {
    return pageOf(decodeURI(pathname));
  } catch {
    return pageOf(pathname);
  }
};

const stateOf = (
  { parts }: UIMessage,
  {
    approval,
    id,
    output,
  }: { approval?: { approved?: boolean }; id: string; output?: unknown },
): StepState => {
  if (approval?.approved === false) {
    return "rejected";
  }
  const failed = parts.some(
    (part) =>
      part.type === "tool-result" &&
      part.toolCallId === id &&
      part.state === "error",
  );
  if (failed) {
    return "failed";
  }
  return output === undefined ? "running" : "done";
};

const isAnswering = (last?: UIMessage) =>
  last?.role !== "user" && last?.parts.at(-1)?.type === "text";

const editingLabel = (waiting?: string, replaces?: string) => {
  if (waiting) {
    return m.chat_editing_waiting();
  }
  return replaces ? m.chat_editing() : m.chat_editing_after();
};

const hintsOf = ({
  crowded,
  problem,
  undecided,
}: {
  crowded: boolean;
  problem?: string;
  undecided: boolean;
}) =>
  [problem, undecided && m.chat_decide_first(), crowded && m.chat_nearly_full()]
    .filter(Boolean)
    .join(" ") || undefined;

export function ChatPanel({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const {
    open,
    setOpen,
    tools,
    starters,
    asked,
    ask,
    photos: attached,
    hold,
  } = use(ChatContext);
  const { currentHref, refresh } = useRouter();
  const page = pageAt(currentHref);
  const language = getLocale();
  const forwardedProps = useMemo(() => ({ language, page }), [language, page]);
  const overlaid = useIsMobile(DOCKED_FROM);
  const {
    messages,
    sendMessage,
    setMessages,
    isLoading,
    error,
    clear,
    stop,
    reload,
    interrupts,
    interruptErrors,
    retryInterrupts,
    resuming,
    isHydrating,
  } = useChat({
    connection,
    threadId: userId,
    persistence: chatStorage,
    tools,
    forwardedProps,
    onFinish: () => refresh(),
  });
  const approvals = interrupts.filter(
    (interrupt) => interrupt.kind === "server-tool-approval",
  );
  const readWeb = messages.some((message) =>
    message.parts.some(
      (part) =>
        part.type === "tool-call" &&
        part.name === SEARCH_WEB &&
        stateOf(message, part) !== "failed",
    ),
  );
  const { decide, decisions, mode, setMode, shown } = useDecisions(approvals, {
    readWeb,
    running: isLoading,
    userId,
  });
  const restarts = [...RESTARTS.values()].some(
    (restarting) => restarting() === error?.message,
  );
  const pending = interrupts[0]?.id;
  const outbox = useOutbox({
    busy: isLoading || isHydrating || resuming || Boolean(pending),
    failed: Boolean(error),
    messages,
    organizationId,
    reload,
    sendMessage,
    setMessages,
  });
  const {
    attach,
    cancel: leaveEdit,
    draft,
    edit,
    edited,
    from,
    problem,
    reading,
    remove,
    replaces,
    reset,
    write,
  } = useDraft(messages, outbox.waiting);
  const sent = useMemo(() => messages.map(photosOf), [messages]);
  const crowded = useMemo(
    () => !isLoading && isCrowded(messages),
    [isLoading, messages],
  );
  useEffect(() => {
    attached.current = sent.flat();
  }, [attached, sent]);
  useEffect(() => {
    hold.current = outbox.pause;
  });
  useEffect(() => keepChatStored(userId), [userId]);
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open && asked) {
      ask(null);
      outbox.send({ ...EMPTY_DRAFT, text: asked });
    }
  });
  const last = messages.at(-1);

  if (!open) {
    return null;
  }

  const quiet =
    outbox.idle && outbox.waiting.length === 0 && !edited && !reading;
  const redo = quiet ? redoable(messages) : undefined;
  const cancel = () => {
    leaveEdit();
    outbox.edit(undefined);
  };
  const restart = () => {
    outbox.restart();
    cancel();
    clear();
  };
  const retryable = interruptErrors.some((failure) => failure.retryable);
  const retry = () => {
    if (restarts) {
      restart();
    } else if (retryable) {
      retryInterrupts();
    } else {
      outbox.again();
    }
  };
  const submit = () => {
    if (reading || isEmpty(draft)) {
      return;
    }
    if (outbox.editing) {
      outbox.rewrite(draft);
    } else {
      outbox.send(draft, replaces);
    }
    reset();
  };
  const hints = hintsOf({
    crowded: crowded && !error,
    problem,
    undecided: shown.length > 0 && !resuming && outbox.waiting.length > 0,
  });

  const panel = (
    <section
      aria-label={m.chat_conversation()}
      className="flex min-h-0 flex-1 flex-col"
      ref={droppedOn(attach)}
    >
      <header className="flex h-12 shrink-0 items-center gap-1 border-b px-4">
        <h2 className="text-sm font-medium">{m.chat_title()}</h2>
        <Button
          aria-label={m.chat_new()}
          className="ml-auto"
          disabled={messages.length === 0 || isLoading}
          onClick={restart}
          size="icon-sm"
          variant="ghost"
        >
          <SquarePenIcon />
        </Button>
        <Button
          aria-label={m.chat_close()}
          onClick={() => setOpen(false)}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </header>

      <div
        aria-live="polite"
        className="flex flex-1 [scrollbar-width:thin] [scrollbar-color:transparent_transparent] flex-col-reverse overflow-y-auto overscroll-contain focus-within:[scrollbar-color:var(--border)_transparent] hover:[scrollbar-color:var(--border)_transparent]"
      >
        <div className="flex flex-col gap-4 p-4 text-sm">
          {messages.length === 0 && !isHydrating && (
            <ChatStarters
              onAsk={(text) => outbox.send({ ...EMPTY_DRAFT, text })}
              onStart={(prompt) => {
                write(prompt);
                composer.current?.focus();
              }}
              starters={starters}
            />
          )}
          {messages.map((message, position) =>
            message.role === "user" ? (
              <UserMessage
                from={sent.slice(0, position).flat().length}
                key={message.id}
                message={message}
                onEdit={
                  redo === message.id
                    ? () => {
                        edit(message.id, draftOf(message));
                        composer.current?.focus();
                      }
                    : undefined
                }
                photos={sent[position] ?? []}
              />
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
                    const input = normalizeLegacyChartInput(part.input);
                    if (
                      part.name === "render_chart" &&
                      part.output?.rendered === true &&
                      Value.Check(McpModel.chart, input)
                    ) {
                      return <ChatChart key={part.id} {...input} />;
                    }
                    if (
                      shown.some(({ toolCallId }) => toolCallId === part.id)
                    ) {
                      return null;
                    }
                    return (
                      <ChatStep
                        key={part.id}
                        name={part.name}
                        onOpen={() => overlaid && setOpen(false)}
                        output={part.output}
                        state={stateOf(message, part)}
                      />
                    );
                  }
                  return null;
                })}
                <ToolApprovals
                  approvals={shown.filter(({ toolCallId }) =>
                    message.parts.some(
                      (part) =>
                        part.type === "tool-call" && part.id === toolCallId,
                    ),
                  )}
                  decide={decide}
                  decisions={decisions}
                  photos={sent.flat().map(({ src }) => src)}
                  resuming={resuming}
                />
                {message === last && !outbox.idle ? null : (
                  <AnswerActions
                    onRetry={
                      redo && message === last && !error
                        ? outbox.again
                        : undefined
                    }
                    text={answerEndingAt(messages, position)}
                  />
                )}
              </div>
            ),
          )}
          {isLoading && !isAnswering(last) ? (
            <p
              className="text-muted-foreground flex items-center gap-2 text-xs"
              role="status"
            >
              <span aria-hidden="true" className="flex gap-1">
                {["0ms", "150ms", "300ms"].map((delay) => (
                  <span
                    className="size-1.5 animate-bounce rounded-full bg-current motion-reduce:animate-none"
                    key={delay}
                    style={{ animationDelay: delay }}
                  />
                ))}
              </span>
              {m.chat_thinking()}
            </p>
          ) : null}
          {error ? (
            <p className="text-destructive" role="alert">
              {error.message}{" "}
              <button
                className="font-medium underline disabled:opacity-50"
                disabled={resuming}
                onClick={retry}
                type="button"
              >
                {restarts ? m.chat_new() : m.chat_retry()}
              </button>
            </p>
          ) : null}
          {interruptErrors.length && !error ? (
            <p className="text-destructive" role="alert">
              {interruptErrors.map(({ message }) => message).join(" ")}{" "}
              {retryable ? (
                <button
                  className="font-medium underline disabled:opacity-50"
                  disabled={resuming}
                  onClick={retryInterrupts}
                  type="button"
                >
                  {m.chat_retry()}
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>

      <WaitingMessages
        editable={!(edited || reading)}
        held={outbox.held}
        onEdit={(message) => {
          outbox.edit(message.key);
          edit(message.key, message);
          composer.current?.focus();
        }}
        onRelease={outbox.release}
        onRemove={outbox.remove}
        waiting={outbox.waiting}
      />
      <Composer
        attach={attach}
        draft={draft}
        editing={editingLabel(outbox.editing, replaces)}
        field={composer}
        from={from}
        loading={isLoading}
        mode={mode}
        onCancelEdit={edited ? cancel : undefined}
        onClose={() => setOpen(false)}
        onDraft={write}
        onMode={setMode}
        onSend={submit}
        onStop={() => {
          outbox.pause();
          stop();
        }}
        problem={hints}
        reading={reading}
        readWeb={readWeb}
        remove={remove}
      />
    </section>
  );

  return overlaid ? (
    <Sheet onOpenChange={setOpen} open>
      <SheetContent
        aria-label={m.chat_title()}
        className="bg-background gap-0 data-[side=right]:w-full"
        showCloseButton={false}
      >
        {panel}
      </SheetContent>
    </Sheet>
  ) : (
    <aside
      aria-label={m.chat_title()}
      className="bg-background sticky top-2 my-2 mr-2 hidden h-[calc(100svh-1rem)] w-96 shrink-0 flex-col rounded-xl shadow-sm xl:flex"
    >
      {panel}
    </aside>
  );
}
