import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@rechop/ui/components/input-group";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import type { RefObject } from "react";

import type { ChatPhoto } from "../lib/chat-photos";
import { useChatStored } from "../lib/chat-storage";
import { AttachButton, PhotoStrip } from "./chat-photos";

export function Composer({
  attach,
  draft,
  field,
  from,
  loading,
  onClose,
  onDraft,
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
  onClose: () => void;
  onDraft: (draft: string) => void;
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
          <span className="text-muted-foreground text-xs">
            {stored
              ? "Stored on this device only"
              : "Not saved: this device refuses it"}
          </span>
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
    </form>
  );
}
