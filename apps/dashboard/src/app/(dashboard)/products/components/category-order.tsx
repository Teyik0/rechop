import { arrayMove } from "@dnd-kit/helpers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import type * as CategoryModel from "@rechop/server/modules/categories/model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@rechop/ui/components/dialog";
import { cn } from "@rechop/ui/lib/utils";
import { useRouter } from "@teyik0/furin/link";
import { GripVerticalIcon } from "lucide-react";
import { useState } from "react";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { announcing } from "./announcements";

export type ListedCategory = Pick<
  CategoryModel.publicCategoryResult,
  "id" | "name" | "version"
>;

const announcements = announcing("Category");

export function CategoryOrderDialog({
  categories,
  onClose,
  open,
}: {
  categories: ListedCategory[];
  onClose: () => void;
  open: boolean;
}) {
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reorder Categories</DialogTitle>
          <DialogDescription>
            Drag them into the order your customers see, in every store. Each
            move is saved at once.
          </DialogDescription>
        </DialogHeader>
        <SortableCategories categories={categories} />
      </DialogContent>
    </Dialog>
  );
}

function SortableCategories({ categories }: { categories: ListedCategory[] }) {
  const { refresh } = useRouter();
  const [listed, setListed] = useState(categories);
  const [saving, setSaving] = useState(false);

  const move = async (from: number, to: number) => {
    const moved = listed[from];
    if (!moved || from === to) {
      return;
    }
    setListed(arrayMove(listed, from, to));
    setSaving(true);
    const { data, error } = await api
      .categories({ id: moved.id })
      .patch({ position: to }, { headers: { "x-version": moved.version } });
    setSaving(false);
    if (error) {
      setListed(listed);
      toastProblem(error.value);
      return;
    }
    setListed(
      arrayMove(listed, from, to).map((category) =>
        category.id === moved.id
          ? { ...category, version: data.version }
          : category,
      ),
    );
    await refresh();
  };

  return (
    <DragDropProvider
      onDragEnd={async ({ canceled, operation: { source } }) => {
        if (!canceled && isSortable(source)) {
          await move(source.initialIndex, source.index);
        }
      }}
      plugins={(defaults) => [...defaults, announcements]}
    >
      <ol
        aria-busy={saving}
        className="-mx-1 grid max-h-[60vh] gap-1 overflow-y-auto px-1 py-1"
      >
        {listed.map((category, index) => (
          <SortableCategory
            disabled={saving}
            id={category.id}
            index={index}
            key={category.id}
            name={category.name}
          />
        ))}
      </ol>
    </DragDropProvider>
  );
}

function SortableCategory({
  disabled,
  id,
  index,
  name,
}: {
  disabled: boolean;
  id: string;
  index: number;
  name: string;
}) {
  const { isDragging, ref } = useSortable({ disabled, id, index });
  return (
    <li
      className={cn(
        "bg-background focus-visible:ring-ring/50 flex cursor-grab touch-manipulation items-center gap-2 rounded-lg border px-3 py-2 text-sm outline-none select-none focus-visible:ring-3",
        isDragging && "cursor-grabbing opacity-60 shadow-lg",
      )}
      ref={ref}
    >
      <GripVerticalIcon
        aria-hidden="true"
        className="text-muted-foreground size-4 shrink-0"
      />
      <span className="truncate first-letter:uppercase">{name}</span>
    </li>
  );
}
