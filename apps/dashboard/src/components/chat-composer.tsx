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
import { AttachButton, PhotoStrip } from "./chat-photos";

function ModeSelect({
  mode,
  onMode,
}: {
  mode: ChatMode;
  onMode: (mode: ChatMode) => void;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex items-center rounded-md text-xs",
        mode === "auto" && "bg-warning/15 text-foreground",
      )}
    >
      <select
        aria-label="Changes"
        className="hover:bg-accent focus-visible:ring-ring/50 field-sizing-content h-6 cursor-pointer appearance-none rounded-md bg-transparent pr-6 pl-2 font-medium outline-none focus-visible:ring-2"
        onChange={({ target }) =>
          onMode(target.value === "auto" ? "auto" : "ask")
        }
        title="Whether the assistant asks before it changes something"
        value={mode}
      >
        <option value="ask">Ask first</option>
        <option value="auto">Auto-approve</option>
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute right-1.5 size-3"
      />
    </span>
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
          aria-label="Message"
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
          placeholder="Ask the assistant…"
          ref={field}
          value={draft}
        />
        <InputGroupAddon align="block-end">
          <AttachButton disabled={reading} onAttach={attach} />
          <ModeSelect mode={mode} onMode={onMode} />
          {loading ? (
            <InputGroupButton
              aria-label="Stop"
              className="ml-auto"
              onClick={onStop}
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
      <p className="text-muted-foreground px-2 pt-1.5 text-center text-[0.6875rem] leading-4">
        {mode === "auto"
          ? "Applies changes, but asks before deletions, discounts and other sensitive ones. "
          : ""}
        {stored
          ? "Stored on this device only."
          : "Not saved: this device refuses it."}
      </p>
    </form>
  );
}
