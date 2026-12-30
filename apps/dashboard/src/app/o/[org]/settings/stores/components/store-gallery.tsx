import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/dom";
import {
  Accessibility,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import { arrayMove } from "@dnd-kit/helpers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import {
  MAX_CAPTION,
  MAX_GALLERY_PHOTOS,
} from "@rechop/server/modules/stores/constants";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { Field, FieldLabel } from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import { cn } from "@rechop/ui/lib/utils";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ImagePlusIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { toast } from "sonner";

import {
  formatCount,
  languageName,
  plural,
} from "../../../../../../lib/format";
import { useLocales } from "../../../../../../lib/locales";
import { m } from "../../../../../../paraglide/messages";
import { DraftImage } from "../../../products/components/product-images";
import type { PhotoDraft } from "./gallery-draft";
import { hasCaption, withCaption } from "./gallery-draft";

const SENSORS = [
  PointerSensor.configure({
    activationConstraints: ({ pointerType }) =>
      pointerType === "touch"
        ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
        : [new PointerActivationConstraints.Distance({ value: 5 })],
  }),
];

const announcements = () =>
  Accessibility.configure({
    screenReaderInstructions: {
      draggable: m.stores_drag_help(),
    },
    announcements: {
      dragstart: ({ operation: { source } }: DragStartEvent) =>
        isSortable(source)
          ? m.stores_drag_start({ position: source.index + 1 })
          : undefined,
      dragover: ({ operation: { source } }: DragOverEvent) =>
        isSortable(source)
          ? m.stores_drag_over({ position: source.index + 1 })
          : undefined,
      dragend: ({ canceled, operation: { source } }: DragEndEvent) => {
        if (!isSortable(source)) {
          return;
        }
        return canceled
          ? m.stores_drag_cancelled({ position: source.initialIndex + 1 })
          : m.stores_drag_end({ position: source.index + 1 });
      },
    },
  });

const summary = (photos: PhotoDraft[]) => {
  const silent = photos.filter((photo) => !hasCaption(photo)).length;
  const count = m.stores_photos_count({
    max: MAX_GALLERY_PHOTOS,
    shown: formatCount(photos.length),
  });
  if (!silent) {
    return photos.length ? count : "";
  }
  return `${count} ${m.stores_photos_silent(plural(silent))}`;
};

export function StoreGallery({
  disabled,
  onChange,
  photos,
  title,
}: {
  disabled: boolean;
  onChange: (photos: PhotoDraft[]) => void;
  photos: PhotoDraft[];
  title: ReactNode;
}) {
  const { inDefault, locales } = useLocales();
  const [spoken] = useState(announcements);
  const [picked, setPicked] = useState<string>();
  const [said, setSaid] = useState("");
  const id = useId();
  const index = photos.findIndex(({ key }) => key === picked);
  const shown = photos[index];

  const add = (files: File[]) => {
    const wrong = files.find(({ type }) => !type.startsWith("image/"));
    if (wrong) {
      toast.error(m.stores_photo_wrong({ file: wrong.name }));
      return;
    }
    if (photos.length + files.length > MAX_GALLERY_PHOTOS) {
      toast.error(m.stores_photos_max({ max: MAX_GALLERY_PHOTOS }));
      return;
    }
    onChange([
      ...photos,
      ...files.map((file) => ({
        file,
        key: crypto.randomUUID(),
        caption: {},
      })),
    ]);
  };
  const move = (to: number) => {
    onChange(arrayMove(photos, index, to));
    setSaid(m.stores_drag_over({ position: to + 1 }));
  };

  return (
    <Card className="overflow-visible">
      <CardHeader>
        <CardTitle className="flex items-center">{title}</CardTitle>
        <CardDescription>{m.stores_gallery_note()}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <DragDropProvider
          onDragEnd={({ canceled, operation: { source } }) => {
            if (!canceled && isSortable(source)) {
              onChange(arrayMove(photos, source.initialIndex, source.index));
            }
          }}
          plugins={(defaults) => [...defaults, spoken]}
          sensors={SENSORS}
        >
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {photos.map((photo, position) => (
              <PhotoTile
                caption={
                  inDefault(photo.caption) ||
                  Object.values(photo.caption).find(Boolean)
                }
                disabled={disabled}
                index={position}
                key={photo.key}
                onPick={() =>
                  setPicked(photo.key === picked ? undefined : photo.key)
                }
                photo={photo}
                picked={photo.key === picked}
              />
            ))}
            {photos.length < MAX_GALLERY_PHOTOS ? (
              <li className="relative">
                <label className="border-input text-muted-foreground hover:bg-accent/50 hover:text-foreground has-focus-visible:ring-ring/50 flex aspect-square flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed text-center text-xs transition-colors has-focus-visible:ring-3">
                  <ImagePlusIcon className="size-5" />
                  {m.stores_add_photos()}
                  <input
                    accept="image/jpeg,image/png,image/webp"
                    aria-label={m.stores_add_photos()}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    multiple
                    name="photos"
                    onChange={(e) => {
                      add([...(e.target.files ?? [])]);
                      e.target.value = "";
                    }}
                    type="file"
                  />
                </label>
              </li>
            ) : null}
          </ul>
        </DragDropProvider>

        {shown ? (
          <div
            aria-label={m.stores_photo({ position: index + 1 })}
            className="bg-popover sticky bottom-20 z-10 grid max-h-[50vh] gap-4 overflow-y-auto rounded-lg border p-4 shadow-lg"
            role="group"
          >
            {locales.map(({ code }) => (
              <Field key={code}>
                <FieldLabel htmlFor={`${id}-${code}`}>
                  {locales.length > 1
                    ? m.stores_caption_in({ language: languageName(code) })
                    : m.stores_caption()}
                </FieldLabel>
                <Input
                  autoComplete="off"
                  id={`${id}-${code}`}
                  lang={code}
                  maxLength={MAX_CAPTION}
                  onChange={(e) =>
                    onChange(
                      photos.map((photo) =>
                        photo.key === shown.key
                          ? {
                              ...photo,
                              caption: withCaption(
                                photo.caption,
                                code,
                                e.target.value,
                              ),
                            }
                          : photo,
                      ),
                    )
                  }
                  value={shown.caption[code] ?? ""}
                />
              </Field>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={index === 0}
                onClick={() => move(index - 1)}
                size="sm"
                type="button"
                variant="outline"
              >
                <ArrowLeftIcon data-icon="inline-start" />
                {m.stores_move_earlier()}
              </Button>
              <Button
                disabled={index === photos.length - 1}
                onClick={() => move(index + 1)}
                size="sm"
                type="button"
                variant="outline"
              >
                <ArrowRightIcon data-icon="inline-start" />
                {m.stores_move_later()}
              </Button>
              <Button
                className="text-destructive ml-auto"
                onClick={() => {
                  onChange(photos.filter(({ key }) => key !== shown.key));
                  setPicked(undefined);
                  setSaid(m.stores_photo_removed({ position: index + 1 }));
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Trash2Icon data-icon="inline-start" />
                {m.common_remove()}
              </Button>
            </div>
          </div>
        ) : null}

        <p className="text-muted-foreground text-sm empty:hidden">
          {summary(photos)}
        </p>
        <p className="sr-only" role="status">
          {said}
        </p>
      </CardContent>
    </Card>
  );
}

function PhotoTile({
  caption,
  disabled,
  index,
  onPick,
  photo,
  picked,
}: {
  caption?: string;
  disabled: boolean;
  index: number;
  onPick: () => void;
  photo: PhotoDraft;
  picked: boolean;
}) {
  const { handleRef, isDragging, ref } = useSortable({
    disabled,
    id: photo.key,
    index,
  });
  return (
    <li
      className={cn(
        "bg-muted relative aspect-square overflow-hidden rounded-lg border",
        picked && "ring-ring ring-3",
        isDragging && "opacity-60 shadow-lg",
      )}
      ref={ref}
    >
      <button
        aria-label={m.stores_photo_captioned({
          caption: caption ?? m.stores_no_caption_said(),
          position: index + 1,
        })}
        aria-pressed={picked}
        className={cn(
          "focus-visible:ring-ring/50 block size-full touch-manipulation outline-none focus-visible:ring-3 focus-visible:ring-inset",
          isDragging ? "cursor-grabbing" : "cursor-grab",
        )}
        onClick={onPick}
        ref={handleRef}
        title={caption}
        type="button"
      >
        <DraftImage
          className="pointer-events-none size-full object-cover select-none"
          draft={photo}
        />
      </button>
      {hasCaption(photo) ? null : (
        <Badge
          className="pointer-events-none absolute bottom-1.5 left-1.5"
          variant="secondary"
        >
          {m.stores_no_caption()}
        </Badge>
      )}
    </li>
  );
}
