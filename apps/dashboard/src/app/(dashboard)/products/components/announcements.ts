import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/dom";
import { Accessibility } from "@dnd-kit/dom";
import { isSortable } from "@dnd-kit/react/sortable";

export const announcing = (noun: string, first = "") =>
  Accessibility.configure({
    announcements: {
      dragstart: ({ operation: { source } }: DragStartEvent) =>
        isSortable(source)
          ? `Picked up ${noun.toLowerCase()} ${source.index + 1}.`
          : undefined,
      dragover: ({ operation: { source } }: DragOverEvent) =>
        isSortable(source)
          ? `${noun} moved to position ${source.index + 1}.`
          : undefined,
      dragend: ({ canceled, operation: { source } }: DragEndEvent) => {
        if (!isSortable(source)) {
          return;
        }
        return canceled
          ? `Reorder cancelled: ${noun.toLowerCase()} back to position ${source.initialIndex + 1}.`
          : `${noun} dropped at position ${source.index + 1}${source.index ? "" : first}.`;
      },
    },
  });
