import { Button } from "@rechop/ui/components/button";
import { XIcon } from "lucide-react";

import type { ChatPhoto } from "../lib/chat-photos";
import { m } from "../paraglide/messages";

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
