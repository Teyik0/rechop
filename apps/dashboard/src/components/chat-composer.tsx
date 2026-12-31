import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@rechop/ui/components/input-group";
import { Spinner } from "@rechop/ui/components/spinner";
import { cn } from "@rechop/ui/lib/utils";
import { ArrowUpIcon, ChevronDownIcon, SquareIcon } from "lucide-react";
import type { RefObject } from "react";

import type { Draft } from "../lib/chat-draft";
import { isEmpty } from "../lib/chat-draft";
import type { ChatMode } from "../lib/chat-mode";
import { useChatStored } from "../lib/chat-storage";
import { m } from "../paraglide/messages";
import { AttachButton, FileList } from "./chat-attachments";
import { PhotoStrip } from "./chat-photos";

const MODES: Record<ChatMode, () => string> = {
  ask: m.chat_mode_ask,
  auto: m.chat_mode_auto,
};

function ModeMenu({
  mode,
  onMode,
}: {
  mode: ChatMode;
  onMode: (mode: ChatMode) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <InputGroupButton
            aria-label={`${m.chat_mode()}: ${MODES[mode]()}`}
            className={cn(mode === "auto" && "bg-warning/15 text-foreground")}
            title={m.chat_mode_hint()}
          />
        }
      >
        {MODES[mode]()}
        <ChevronDownIcon className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto" side="top">
        <DropdownMenuRadioGroup onValueChange={onMode} value={mode}>
          {(["ask", "auto"] as const).map((value) => (
            <DropdownMenuRadioItem
              className={MENU_ITEM}
              key={value}
              value={value}
            >
              {MODES[value]()}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Composer({
  attach,
  draft,
  editing,
  field,
  from,
  loading,
  mode,
  onCancelEdit,
  onClose,
  onDraft,
  onMode,
  onSend,
  onStop,
  problem,
  reading,
  readWeb,
  remove,
}: {
  attach: (files: File[]) => void;
  draft: Draft;
  editing: string;
  field: RefObject<HTMLTextAreaElement | null>;
  from: number;
  loading: boolean;
  mode: ChatMode;
  onCancelEdit?: () => void;
  onClose: () => void;
  onDraft: (draft: string) => void;
  onMode: (mode: ChatMode) => void;
  onSend: () => void;
  onStop: () => void;
  problem?: string;
  reading: boolean;
  readWeb: boolean;
  remove: (key: string) => void;
}) {
  const stored = useChatStored();
  const notes = [
    mode === "auto" && readWeb && m.chat_mode_web_note(),
    !stored && m.chat_not_stored(),
  ].filter(Boolean);
  return (
    <form
      className="p-2 pt-0"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      {problem ? (
        <p className="text-destructive px-2 pb-2 text-xs" role="alert">
          {problem}
        </p>
      ) : null}
      {onCancelEdit ? (
        <p className="text-muted-foreground flex items-center justify-between gap-2 px-2 pb-2 text-xs">
          {editing}
          <Button
            onClick={onCancelEdit}
            size="xs"
            type="button"
            variant="ghost"
          >
            {m.common_cancel()}
          </Button>
        </p>
      ) : null}
      <InputGroup>
        {draft.photos.length + draft.files.length > 0 ? (
          <InputGroupAddon
            align="block-start"
            className="flex-col items-stretch"
          >
            <PhotoStrip from={from} onRemove={remove} photos={draft.photos} />
            <FileList files={draft.files} onRemove={remove} />
          </InputGroupAddon>
        ) : null}
        <InputGroupTextarea
          aria-label={m.chat_message()}
          className="max-h-40"
          name="message"
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              (onCancelEdit ?? onClose)();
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
          placeholder={m.chat_placeholder()}
          ref={field}
          value={draft.text}
        />
        <InputGroupAddon align="block-end">
          <AttachButton disabled={reading} onAttach={attach} />
          <ModeMenu mode={mode} onMode={onMode} />
          <span className="ml-auto flex items-center gap-1">
            {reading ? (
              <Spinner
                aria-label={m.chat_files_reading()}
                className="size-3.5"
              />
            ) : null}
            {loading ? (
              <InputGroupButton
                aria-label={m.chat_stop()}
                onClick={onStop}
                size="icon-xs"
                variant="secondary"
              >
                <SquareIcon />
              </InputGroupButton>
            ) : null}
            {loading && isEmpty(draft) ? null : (
              <InputGroupButton
                aria-label={loading ? m.chat_send_after() : m.chat_send()}
                disabled={reading}
                size="icon-xs"
                title={loading ? m.chat_send_after() : undefined}
                type="submit"
                variant="default"
              >
                <ArrowUpIcon />
              </InputGroupButton>
            )}
          </span>
        </InputGroupAddon>
      </InputGroup>
      {notes.length > 0 ? (
        <p className="text-muted-foreground px-2 pt-1.5 text-center text-[0.6875rem] leading-4">
          {notes.join(" ")}
        </p>
      ) : null}
    </form>
  );
}
