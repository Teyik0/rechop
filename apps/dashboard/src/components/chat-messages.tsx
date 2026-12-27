import { Button } from "@rechop/ui/components/button";
import type { UIMessage } from "@tanstack/ai/client";
import { CopyIcon, PencilIcon, RotateCcwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { filesOf } from "../lib/chat-files";
import type { ChatPhoto } from "../lib/chat-photos";
import { m } from "../paraglide/messages";
import { FileList } from "./chat-attachments";
import { PhotoStrip } from "./chat-photos";

function Action({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      aria-label={label}
      className="text-muted-foreground hover:text-foreground"
      onClick={onClick}
      size="icon-xs"
      title={label}
      variant="ghost"
    >
      {children}
    </Button>
  );
}

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(m.common_copied());
  } catch {
    toast.error(m.common_copy_failed());
  }
};

export function AnswerActions({
  onRetry,
  text,
}: {
  onRetry?: () => void;
  text: string | null;
}) {
  return text || onRetry ? (
    <div className="-ml-1 flex gap-0.5">
      {text ? (
        <Action label={m.chat_copy()} onClick={() => copy(text)}>
          <CopyIcon />
        </Action>
      ) : null}
      {onRetry ? (
        <Action label={m.chat_again()} onClick={onRetry}>
          <RotateCcwIcon />
        </Action>
      ) : null}
    </div>
  ) : null;
}

export function UserMessage({
  from,
  message,
  onEdit,
  photos,
}: {
  from: number;
  message: UIMessage;
  onEdit?: () => void;
  photos: ChatPhoto[];
}) {
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-1 self-end">
      <div className="bg-muted flex max-w-full min-w-0 flex-col gap-2 rounded-2xl rounded-br-sm px-3 py-2 wrap-anywhere whitespace-pre-wrap">
        <PhotoStrip from={from} photos={photos} />
        <FileList files={filesOf(message)} />
        {message.parts.map((part) =>
          part.type === "text" ? part.content : null,
        )}
      </div>
      {onEdit ? (
        <Action label={m.chat_edit()} onClick={onEdit}>
          <PencilIcon />
        </Action>
      ) : null}
    </div>
  );
}
