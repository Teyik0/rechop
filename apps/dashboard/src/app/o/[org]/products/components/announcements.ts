import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/dom";
import { Accessibility } from "@dnd-kit/dom";
import { isSortable } from "@dnd-kit/react/sortable";

import { m } from "../../../../../paraglide/messages";

export const announcing = (what: "category" | "image") =>
  Accessibility.configure({
    announcements: {
      dragstart: ({ operation: { source } }: DragStartEvent) =>
        isSortable(source)
          ? m.products_drag_picked({ position: source.index + 1, what })
          : undefined,
      dragover: ({ operation: { source } }: DragOverEvent) =>
        isSortable(source)
          ? m.products_drag_moved({ position: source.index + 1, what })
          : undefined,
      dragend: ({ canceled, operation: { source } }: DragEndEvent) => {
        if (!isSortable(source)) {
          return;
        }
        if (canceled) {
          return m.products_drag_cancelled({
            position: source.initialIndex + 1,
            what,
          });
        }
        return what === "image" && source.index === 0
          ? m.products_drag_dropped_cover()
          : m.products_drag_dropped({ position: source.index + 1, what });
      },
    },
  });
