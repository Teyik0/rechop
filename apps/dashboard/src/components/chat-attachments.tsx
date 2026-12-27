import { PHOTO_TYPES } from "@rechop/server/modules/mcp/constants";
import { Button } from "@rechop/ui/components/button";
import { InputGroupButton } from "@rechop/ui/components/input-group";
import { FileTextIcon, PaperclipIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import type { ChatFile } from "../lib/chat-files";
import { formatBytes } from "../lib/format";
import { m } from "../paraglide/messages";

const ACCEPT = [
  ...PHOTO_TYPES,
  ".csv",
  "text/csv",
  ".pdf",
  "application/pdf",
].join(",");

export const droppedOn =
  (attach: (files: File[]) => void) => (zone: HTMLElement | null) => {
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
      }
    };
    const onDrop = (event: DragEvent) => {
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) {
        event.preventDefault();
        attach(files);
      }
    };
    zone?.addEventListener("dragover", onDragOver);
    zone?.addEventListener("drop", onDrop);
    return () => {
      zone?.removeEventListener("dragover", onDragOver);
      zone?.removeEventListener("drop", onDrop);
    };
  };

export function FileList({
  files,
  onRemove,
}: {
  files: ChatFile[];
  onRemove?: (key: string) => void;
}) {
  return files.length > 0 ? (
    <ul className="flex min-w-0 flex-col gap-1.5">
      {files.map(({ key, name, size }) => (
        <li
          className="bg-background text-foreground flex max-w-full min-w-0 items-center gap-2 self-start rounded-lg border py-1 pr-1 pl-2 text-xs"
          key={key}
        >
          <FileTextIcon
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0"
          />
          <span className="truncate font-medium" title={name}>
            {name}
          </span>
          <span className="text-muted-foreground shrink-0 pr-1 tabular-nums">
            {formatBytes(size)}
          </span>
          {onRemove ? (
            <Button
              aria-label={m.chat_file_remove({ name })}
              onClick={() => onRemove(key)}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <XIcon />
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  ) : null;
}

export function AttachButton({
  disabled,
  onAttach,
}: {
  disabled: boolean;
  onAttach: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        accept={ACCEPT}
        aria-label={m.chat_files()}
        className="hidden"
        multiple
        onChange={(event) => {
          onAttach([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
        ref={input}
        type="file"
      />
      <InputGroupButton
        aria-label={m.chat_files_attach()}
        disabled={disabled}
        onClick={() => input.current?.click()}
        size="icon-xs"
        title={m.chat_files_attach()}
      >
        <PaperclipIcon />
      </InputGroupButton>
    </>
  );
}
