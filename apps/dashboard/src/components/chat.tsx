import * as McpModel from "@rechop/server/modules/mcp/model";
import { Button } from "@rechop/ui/components/button";
import type { AnyFormApi } from "@rechop/ui/components/form";
import { useSelector } from "@rechop/ui/components/form";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@rechop/ui/components/input-group";
import { Sheet, SheetContent } from "@rechop/ui/components/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rechop/ui/components/tooltip";
import { useIsMobile } from "@rechop/ui/hooks/use-mobile";
import { standardSchema } from "@rechop/ui/lib/schema";
import { cn } from "@rechop/ui/lib/utils";
import { fetchServerSentEvents, useChat } from "@tanstack/ai-react";
import { toolDefinition } from "@tanstack/ai/client";
import type { AnyClientTool } from "@tanstack/ai/client";
import { Markdown } from "@tanstack/markdown/react";
import { useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import type { UnwrapSchema } from "elysia";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronRightIcon,
  MessageCircleIcon,
  ShieldAlertIcon,
  SparklesIcon,
  SquareIcon,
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

import type { ChatPhoto, PhotoOf } from "../lib/chat-photos";
import { imagePart, photoFinder, photosOf } from "../lib/chat-photos";
import { chatStorage, keepChatStored } from "../lib/chat-storage";
import { formatDateTime } from "../lib/format";
import { ChatChart, markdownComponents } from "./chat-chart";
import { AttachButton, droppedOn, PhotoStrip, usePhotos } from "./chat-photos";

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
});

interface Starter {
  label: string;
  prompt: string;
}

export const useAsk = () => use(ChatContext).ask;

const RESTARTS = new Map([
  [413, "This conversation is too long for the assistant. Start a new one."],
  [
    409,
    "This conversation holds customer data, which the assistant no longer reads. Start a new one.",
  ],
]);
const limitReached = t.Object({ detail: t.String(), resetAt: t.String() });

const refusalOf = async (response: Response) => {
  const restart = RESTARTS.get(response.status);
  if (restart) {
    return restart;
  }
  if (response.status !== 429) {
    return null;
  }
  try {
    const problem: unknown = await response.clone().json();
    return Value.Check(limitReached, problem)
      ? `${problem.detail} You can write again on ${formatDateTime(problem.resetAt)}.`
      : null;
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

const connection = fetchServerSentEvents("/api/chat", {
  fetchClient: Object.assign(fetchChat, fetch),
});
const NO_CLEARS: Record<string, string[]> = {};

type Approval = Extract<
  ReturnType<typeof useChat>["interrupts"][number],
  { kind: "server-tool-approval" }
>;

const DOCKED_FROM = 1280;

const normalizeLegacyChartInput = (input: unknown) => {
  if (typeof input !== "object" || input === null || !("unit" in input)) {
    return input;
  }
  return input.unit === "cents" ? { ...input, unit: "EUR" } : input;
};

const SUGGESTIONS = [
  "Which products are low on stock?",
  "How much did we sell this week?",
  "How many orders are left to ship?",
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
      aria-label="Filled by the assistant"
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
            aria-label="Toggle assistant"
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
      <TooltipContent>Assistant (⌘J / Ctrl+J)</TooltipContent>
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
      <p className="text-muted-foreground mb-1">
        Ask about sales, products or stock, or attach photos to create products
        from them. The assistant never reads your customers or their orders:
        attach no photo that shows one, such as an address label.
      </p>
      {starters.map(({ label, prompt }) => (
        <Button
          className="h-auto justify-start py-2 text-left whitespace-normal"
          key={label}
          onClick={() => onStart(prompt)}
          variant="outline"
        >
          <SparklesIcon className="text-primary" />
          {label}
        </Button>
      ))}
      {SUGGESTIONS.map((suggestion) => (
        <Button
          className="h-auto justify-start py-2 text-left whitespace-normal"
          key={suggestion}
          onClick={() => onAsk(suggestion)}
          variant="outline"
        >
          {suggestion}
        </Button>
      ))}
    </div>
  );
}

export function ChatPanel({ userId }: { userId: string }) {
  const {
    open,
    setOpen,
    tools,
    starters,
    asked,
    ask,
    photos: attached,
  } = use(ChatContext);
  const { refresh } = useRouter();
  const overlaid = useIsMobile(DOCKED_FROM);
  const {
    messages,
    sendMessage,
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
    onFinish: () => refresh(),
  });
  const approvals = interrupts.filter(
    (interrupt) => interrupt.kind === "server-tool-approval",
  );
  const [decisions, setDecisions] = useState<
    Record<string, boolean | undefined>
  >({});
  const decide = (approval: Approval, approved?: boolean) => {
    setDecisions((current) => ({ ...current, [approval.id]: approved }));
    if (approved === undefined) {
      approval.clearResolution();
    } else {
      approval.resolveInterrupt(approved);
    }
  };
  const restarts = [...RESTARTS.values()].includes(error?.message ?? "");
  const retry = () => {
    if (restarts) {
      clear();
    } else if (interruptErrors.some(({ retryable }) => retryable)) {
      retryInterrupts();
    } else {
      reload();
    }
  };
  const [draft, setDraft] = useState("");
  const sent = useMemo(() => messages.map(photosOf), [messages]);
  const sentPhotos = sent.flat().length;
  const { attach, photos, problem, reading, ...drafted } =
    usePhotos(sentPhotos);
  useEffect(() => {
    attached.current = sent.flat();
  }, [attached, sent]);
  useEffect(() => keepChatStored(userId), [userId]);
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open && asked && !isLoading && !isHydrating) {
      ask(null);
      sendMessage(asked);
    }
  }, [open, asked, isLoading, isHydrating, ask, sendMessage]);
  const last = messages.at(-1);
  const thinking =
    isLoading && (last?.role === "user" || last?.parts.at(-1)?.type !== "text");

  if (!open) {
    return null;
  }

  const busy = isLoading || isHydrating;
  const send = (written: string) => {
    const content = written.trim();
    if (busy || reading || !(content || photos.length > 0)) {
      return false;
    }
    sendMessage(
      photos.length > 0
        ? {
            content: [
              ...(content ? [{ type: "text" as const, content }] : []),
              ...photos.map(imagePart),
            ],
          }
        : content,
    );
    drafted.clear();
    return true;
  };

  const panel = (
    <section
      aria-label="Conversation"
      className="flex min-h-0 flex-1 flex-col"
      ref={droppedOn(attach)}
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
              onAsk={send}
              onStart={(prompt) => {
                setDraft(prompt);
                composer.current?.focus();
              }}
              starters={starters}
            />
          )}
          {messages.map((message, position) =>
            message.role === "user" ? (
              <div
                className="bg-muted flex max-w-[85%] flex-col gap-2 self-end rounded-2xl rounded-br-sm px-3 py-2 whitespace-pre-wrap"
                key={message.id}
              >
                <PhotoStrip
                  from={sent.slice(0, position).flat().length}
                  photos={sent[position] ?? []}
                />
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
                    const input = normalizeLegacyChartInput(part.input);
                    if (
                      part.name === "render_chart" &&
                      part.output?.rendered === true &&
                      Value.Check(McpModel.chart, input)
                    ) {
                      return <ChatChart key={part.id} {...input} />;
                    }
                    if (
                      approvals.some(({ toolCallId }) => toolCallId === part.id)
                    ) {
                      return null;
                    }
                    return (
                      <ToolCall
                        key={part.id}
                        name={part.name}
                        output={part.output}
                        rejected={part.approval?.approved === false}
                      />
                    );
                  }
                  return null;
                })}
                <ToolApprovals
                  approvals={approvals.filter(({ toolCallId }) =>
                    message.parts.some(
                      (part) =>
                        part.type === "tool-call" && part.id === toolCallId,
                    ),
                  )}
                  decide={decide}
                  decisions={decisions}
                  resuming={resuming}
                />
              </div>
            ),
          )}
          {thinking ? (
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
              Thinking…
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
                {restarts ? "New conversation" : "Retry"}
              </button>
            </p>
          ) : null}
          {interruptErrors.length && !error ? (
            <p className="text-destructive" role="alert">
              {interruptErrors.map(({ message }) => message).join(" ")}{" "}
              {interruptErrors.some(({ retryable }) => retryable) ? (
                <button
                  className="font-medium underline disabled:opacity-50"
                  disabled={resuming}
                  onClick={retryInterrupts}
                  type="button"
                >
                  Retry
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>

      <form
        className="p-2 pt-0"
        onSubmit={(event) => {
          event.preventDefault();
          if (send(draft)) {
            setDraft("");
          }
        }}
      >
        {problem ? (
          <p className="text-destructive px-2 pb-2 text-xs" role="alert">
            {problem}
          </p>
        ) : null}
        <InputGroup>
          {photos.length > 0 ? (
            <InputGroupAddon align="block-start">
              <PhotoStrip
                from={sentPhotos}
                onRemove={drafted.remove}
                photos={photos}
              />
            </InputGroupAddon>
          ) : null}
          <InputGroupTextarea
            aria-label="Message"
            className="max-h-40"
            name="message"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setOpen(false);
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
            onPaste={(event) => {
              const { files, types } = event.clipboardData;
              if (files.length > 0 && !types.includes("text/plain")) {
                event.preventDefault();
                attach([...files]);
              }
            }}
            placeholder="Ask the assistant…"
            ref={composer}
            value={draft}
          />
          <InputGroupAddon align="block-end">
            <AttachButton disabled={reading} onAttach={attach} />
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
                disabled={reading}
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
    </section>
  );

  return overlaid ? (
    <Sheet onOpenChange={setOpen} open>
      <SheetContent
        aria-label="Assistant"
        className="bg-background gap-0 data-[side=right]:w-full"
        showCloseButton={false}
      >
        {panel}
      </SheetContent>
    </Sheet>
  ) : (
    <aside
      aria-label="Assistant"
      className="bg-background sticky top-2 my-2 mr-2 hidden h-[calc(100svh-1rem)] w-96 shrink-0 flex-col rounded-xl shadow-sm xl:flex"
    >
      {panel}
    </aside>
  );
}

interface Decisions {
  decide: (approval: Approval, approved?: boolean) => void;
  decisions: Record<string, boolean | undefined>;
}

function ToolApprovals({
  approvals,
  decide,
  decisions,
  resuming,
}: Decisions & {
  approvals: Approval[];
  resuming: boolean;
}) {
  const pending = approvals.filter(({ status }) => status === "pending");
  const resolveAll = (approved: boolean) => {
    for (const approval of pending) {
      decide(approval, approved);
    }
  };
  if (approvals.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Changes waiting for approval"
      className="divide-y rounded-lg border text-xs"
    >
      <header className="flex items-center gap-2 px-3 py-2">
        <ShieldAlertIcon
          aria-hidden="true"
          className="text-warning size-3.5 shrink-0"
        />
        <span className="mr-auto font-medium">
          {approvals.length === 1
            ? "1 change to approve"
            : `${approvals.length} changes to approve`}
        </span>
        {pending.length > 1 ? (
          <>
            <Button
              disabled={resuming}
              onClick={() => resolveAll(false)}
              size="xs"
              variant="outline"
            >
              Reject All
            </Button>
            <Button
              disabled={resuming}
              onClick={() => resolveAll(true)}
              size="xs"
            >
              Approve All
            </Button>
          </>
        ) : null}
      </header>
      {approvals.map((approval) => (
        <ApprovalRow
          approval={approval}
          approved={decisions[approval.id]}
          decide={decide}
          key={approval.id}
          opened={
            approvals.length === 1 || approval.toolName.includes("discount")
          }
          resuming={resuming}
        />
      ))}
    </section>
  );
}

function ApprovalRow({
  approval,
  approved,
  decide,
  opened,
  resuming,
}: Pick<Decisions, "decide"> & {
  approval: Approval;
  approved: boolean | undefined;
  opened: boolean;
  resuming: boolean;
}) {
  const [open, setOpen] = useState(opened);
  const fields =
    typeof approval.originalArgs === "object" && approval.originalArgs !== null
      ? Object.fromEntries(Object.entries(approval.originalArgs))
      : {};
  const subject = [fields.name, fields.code, fields.id].find(
    (value) => typeof value === "string",
  );
  const resolve = (decision: boolean) => decide(approval, decision);

  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <button
          aria-expanded={open}
          className="hover:text-foreground focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2"
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          <span className="shrink-0 font-mono" translate="no">
            {approval.toolName}
          </span>
          {subject ? (
            <span className="text-muted-foreground truncate">{subject}</span>
          ) : null}
        </button>
        {approval.status === "pending" ? (
          <>
            <Button
              aria-label="Reject"
              disabled={resuming}
              onClick={() => resolve(false)}
              size="icon-xs"
              title="Reject"
              variant="ghost"
            >
              <XIcon />
            </Button>
            <Button
              aria-label="Approve"
              disabled={resuming}
              onClick={() => resolve(true)}
              size="icon-xs"
              title="Approve"
              variant="secondary"
            >
              <CheckIcon />
            </Button>
          </>
        ) : (
          <span
            className="text-muted-foreground flex shrink-0 items-center gap-1"
            role="status"
          >
            {approval.status === "staged" || approval.status === "error" ? (
              <>
                {approval.status === "error" && "Not applied"}
                {approval.status === "staged" &&
                  (approved ? "Approved" : "Rejected")}
                <Button
                  disabled={resuming}
                  onClick={() => decide(approval)}
                  size="xs"
                  variant="ghost"
                >
                  Undo
                </Button>
              </>
            ) : (
              "Applying…"
            )}
          </span>
        )}
      </div>
      {open ? (
        <pre
          className="bg-muted max-h-48 overflow-auto rounded-md p-2 font-mono break-words whitespace-pre-wrap"
          translate="no"
        >
          {JSON.stringify(approval.originalArgs, null, 2)}
        </pre>
      ) : null}
      {approval.errors.map(({ message }) => (
        <p className="text-destructive" key={message} role="alert">
          {message}
        </p>
      ))}
    </div>
  );
}

function ToolCall({
  name,
  output,
  rejected,
}: {
  name: string;
  output: unknown;
  rejected: boolean;
}) {
  const filled =
    typeof output === "object" &&
    output !== null &&
    "filled" in output &&
    Array.isArray(output.filled)
      ? output.filled
      : [];
  return (
    <span className="text-muted-foreground inline-flex w-fit flex-wrap items-center gap-x-1.5 rounded-md border px-1.5 py-0.5 font-mono text-xs">
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          output === undefined ? "bg-warning animate-pulse" : "bg-success",
          rejected && "bg-destructive animate-none",
        )}
      />
      {name}
      {rejected ? (
        <span className="text-muted-foreground/70">· rejected</span>
      ) : null}
      {filled.length > 0 ? (
        <span className="text-muted-foreground/70">· {filled.join(", ")}</span>
      ) : null}
    </span>
  );
}
