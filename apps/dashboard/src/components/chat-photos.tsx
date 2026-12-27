import {
  MAX_CHAT_PHOTOS,
  MAX_MESSAGE_PHOTOS,
  PHOTO_TYPES,
} from "@rechop/server/modules/mcp/constants";
import { Button } from "@rechop/ui/components/button";
import { InputGroupButton } from "@rechop/ui/components/input-group";
import { ImagePlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import type { ChatPhoto } from "../lib/chat-photos";
import { attachable } from "../lib/chat-photos";
import { m } from "../paraglide/messages";

const ACCEPT = PHOTO_TYPES.join(",");

const refusal = (sent: number) =>
  sent >= MAX_CHAT_PHOTOS || MAX_CHAT_PHOTOS - sent < MAX_MESSAGE_PHOTOS
    ? m.chat_photos_conversation_full({ max: MAX_CHAT_PHOTOS })
    : m.chat_photos_message_full({ max: MAX_MESSAGE_PHOTOS });

export function usePhotos(sent: number) {
  const [photos, setPhotos] = useState<ChatPhoto[]>([]);
  const [problem, setProblem] = useState<string>();
  const [reading, setReading] = useState(false);
  const room = Math.min(
    MAX_MESSAGE_PHOTOS,
    Math.max(0, MAX_CHAT_PHOTOS - sent),
  );

  const attach = async (files: File[]) => {
    const images = files.filter(({ type }) => type.startsWith("image/"));
    if (reading || files.length === 0) {
      return;
    }
    if (images.length < files.length) {
      setProblem(m.chat_photos_only());
      return;
    }
    if (photos.length + images.length > room) {
      setProblem(refusal(sent));
      return;
    }
    setProblem(undefined);
    setReading(true);
    const read = await Promise.allSettled(images.map(attachable));
    const unread = images.filter(
      (_, index) => read[index]?.status !== "fulfilled",
    );
    setPhotos((current) => [
      ...current,
      ...read.flatMap((one) => (one.status === "fulfilled" ? one.value : [])),
    ]);
    if (unread.length > 0) {
      setProblem(
        m.chat_photos_unread({
          names: unread.map(({ name }) => name).join(", "),
        }),
      );
    }
    setReading(false);
  };

  return {
    attach,
    photos,
    problem,
    reading,
    clear: () => {
      setPhotos([]);
      setProblem(undefined);
    },
    remove: (removed: string) => {
      setProblem(undefined);
      setPhotos((current) => current.filter(({ key }) => key !== removed));
    },
  };
}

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

export function PhotoStrip({
  from,
  onRemove,
  photos,
}: {
  from: number;
  onRemove?: (key: string) => void;
  photos: ChatPhoto[];
}) {
  return photos.length > 0 ? (
    <ul className="flex flex-wrap gap-2">
      {photos.map(({ key, src }, index) => {
        const number = from + index + 1;
        return (
          <li className="relative" key={key}>
            <img
              alt={m.chat_photo({ number })}
              className="bg-muted size-16 rounded-lg border object-cover"
              height={64}
              src={src}
              width={64}
            />
            <span
              aria-hidden="true"
              className="bg-background/85 absolute bottom-1 left-1 rounded px-1 text-[0.625rem] leading-4 font-medium"
            >
              {number}
            </span>
            {onRemove ? (
              <Button
                aria-label={m.chat_photo_remove({ number })}
                className="absolute -top-1.5 -right-1.5 size-6 rounded-full"
                onClick={() => onRemove(key)}
                size="icon-xs"
                type="button"
                variant="secondary"
              >
                <XIcon />
              </Button>
            ) : null}
          </li>
        );
      })}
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
        aria-label={m.chat_photos()}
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
        aria-label={m.chat_photos_attach()}
        disabled={disabled}
        onClick={() => input.current?.click()}
        size="icon-xs"
        title={m.chat_photos_attach()}
      >
        <ImagePlusIcon />
      </InputGroupButton>
    </>
  );
}
