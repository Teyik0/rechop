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
import { cn } from "@rechop/ui/lib/utils";
import { ArrowUpIcon, ChevronDownIcon, SquareIcon } from "lucide-react";
import type { RefObject } from "react";

import type { ChatMode } from "../lib/chat-mode";
import type { ChatPhoto } from "../lib/chat-photos";
import { useChatStored } from "../lib/chat-storage";
import { m } from "../paraglide/messages";
import { AttachButton, PhotoStrip } from "./chat-photos";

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
  field,
  from,
  loading,
  mode,
  onClose,
  onDraft,
  onMode,
  onSend,
  onStop,
  photos,
  problem,
  reading,
  remove,
}: {
  attach: (files: File[]) => void;
  draft: string;
  field: RefObject<HTMLTextAreaElement | null>;
  from: number;
  loading: boolean;
  mode: ChatMode;
  onClose: () => void;
  onDraft: (draft: string) => void;
  onMode: (mode: ChatMode) => void;
  onSend: () => void;
  onStop: () => void;
  photos: ChatPhoto[];
  problem?: string;
  reading: boolean;
  remove: (key: string) => void;
}) {
  const stored = useChatStored();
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
      <InputGroup>
        {photos.length > 0 ? (
          <InputGroupAddon align="block-start">
            <PhotoStrip from={from} onRemove={remove} photos={photos} />
          </InputGroupAddon>
        ) : null}
        <InputGroupTextarea
          aria-label={m.chat_message()}
          className="max-h-40"
          name="message"
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onClose();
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
          value={draft}
        />
        <InputGroupAddon align="block-end">
          <AttachButton disabled={reading} onAttach={attach} />
          <ModeMenu mode={mode} onMode={onMode} />
          {loading ? (
            <InputGroupButton
              aria-label={m.chat_stop()}
              className="ml-auto"
              onClick={onStop}
              size="icon-xs"
              variant="secondary"
            >
              <SquareIcon />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              aria-label={m.chat_send()}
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
      <p className="text-muted-foreground px-2 pt-1.5 text-center text-[0.6875rem] leading-4">
        {mode === "auto" ? `${m.chat_mode_auto_note()} ` : null}
        {stored ? m.chat_stored() : m.chat_not_stored()}
      </p>
    </form>
  );
}
