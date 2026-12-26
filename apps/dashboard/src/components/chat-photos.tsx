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

const ACCEPT = PHOTO_TYPES.join(",");

const refusal = (sent: number) =>
  sent >= MAX_CHAT_PHOTOS || MAX_CHAT_PHOTOS - sent < MAX_MESSAGE_PHOTOS
    ? `A conversation holds up to ${MAX_CHAT_PHOTOS} photos. Start a new one to add others.`
    : `A message takes up to ${MAX_MESSAGE_PHOTOS} photos.`;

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
      setProblem("The assistant reads photos only.");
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
        `${unread.map(({ name }) => name).join(", ")} could not be read. Use a JPEG, PNG or WebP photo.`,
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
        const label = `Photo ${from + index + 1}`;
        return (
          <li className="relative" key={key}>
            <img
              alt={label}
              className="bg-muted size-16 rounded-lg border object-cover"
              height={64}
              src={src}
              width={64}
            />
            <span
              aria-hidden="true"
              className="bg-background/85 absolute bottom-1 left-1 rounded px-1 text-[0.625rem] leading-4 font-medium"
            >
              {from + index + 1}
            </span>
            {onRemove ? (
              <Button
                aria-label={`Remove ${label.toLowerCase()}`}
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
        aria-label="Photos"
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
        aria-label="Attach photos"
        disabled={disabled}
        onClick={() => input.current?.click()}
        size="icon-xs"
        title="Attach photos"
      >
        <ImagePlusIcon />
      </InputGroupButton>
    </>
  );
}
