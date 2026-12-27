import { Button } from "@rechop/ui/components/button";
import { PencilIcon, XIcon } from "lucide-react";

import type { Outgoing } from "../lib/chat-outbox";
import { m } from "../paraglide/messages";

const summaryOf = ({ files, photos, text }: Outgoing) =>
  [
    text.trim(),
    ...files.map(({ name }) => name),
    photos.length > 0 && m.chat_waiting_photos({ count: photos.length }),
  ]
    .filter(Boolean)
    .join(" · ");

export function WaitingMessages({
  editable,
  held,
  onEdit,
  onRelease,
  onRemove,
  waiting,
}: {
  editable: boolean;
  held: boolean;
  onEdit: (message: Outgoing) => void;
  onRelease: () => void;
  onRemove: (key: string) => void;
  waiting: Outgoing[];
}) {
  return waiting.length > 0 ? (
    <section
      aria-label={m.chat_waiting()}
      className="mx-2 mb-2 rounded-lg border border-dashed px-2 py-1.5 text-xs"
    >
      <p className="text-muted-foreground flex items-center justify-between gap-2">
        {held ? m.chat_waiting_held() : m.chat_waiting()}
        {held ? (
          <Button
            disabled={!editable}
            onClick={onRelease}
            size="xs"
            type="button"
            variant="outline"
          >
            {m.chat_send()}
          </Button>
        ) : null}
      </p>
      <ol className="max-h-32 overflow-y-auto">
        {waiting.map((message) => {
          const summary = summaryOf(message);
          return (
            <li className="flex items-center gap-1" key={message.key}>
              <span className="min-w-0 flex-1 truncate" title={summary}>
                {summary}
              </span>
              <Button
                aria-label={m.chat_edit()}
                disabled={!editable}
                onClick={() => onEdit(message)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <PencilIcon />
              </Button>
              <Button
                aria-label={m.chat_waiting_remove()}
                disabled={!editable}
                onClick={() => onRemove(message.key)}
                size="icon-xs"
                type="button"
                variant="ghost"
              >
                <XIcon />
              </Button>
            </li>
          );
        })}
      </ol>
    </section>
  ) : null;
}
