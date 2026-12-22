import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/dom";
import { Accessibility } from "@dnd-kit/dom";
import { arrayMove } from "@dnd-kit/helpers";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import * as ProductModel from "@rechop/server/modules/products/model";
import type { ImageResult } from "@rechop/server/modules/shared";
import { imageFile, MAX_FILES_BYTES } from "@rechop/server/modules/shared";
import { Badge } from "@rechop/ui/components/badge";
import { Button, buttonVariants } from "@rechop/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { FieldError } from "@rechop/ui/components/field";
import { standardSchema } from "@rechop/ui/lib/schema";
import { cn } from "@rechop/ui/lib/utils";
import {
  ImagePlusIcon,
  RefreshCwIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { hasEdits } from "../../../../lib/locales";

export interface ImageDraft {
  file?: File;
  id?: string;
  key: string;
  url?: string;
}

export const draftsOf = (images: ImageResult[]): ImageDraft[] =>
  images.map(({ id, urlMedium }) => ({
    id,
    key: id,
    url: urlMedium,
  }));

export function imageOperations(images: ImageResult[], drafts: ImageDraft[]) {
  const kept = new Set(drafts.map(({ id }) => id));
  return {
    create: drafts.flatMap(({ file, id, key }, position) =>
      !id && file ? [{ ref: key, file, position }] : [],
    ),
    update: drafts.flatMap(({ file, id }, position) => {
      const image = images.find((saved) => saved.id === id);
      return image && (file || image.position !== position)
        ? [{ file, id: image.id, position }]
        : [];
    }),
    delete: images.filter(({ id }) => !kept.has(id)).map(({ id }) => id),
  } satisfies ProductModel.imageOperations;
}

export const shownImages = (keys: string[], images: ImageDraft[]) =>
  keys.flatMap((key) => images.find((image) => image.key === key) ?? []);

export const newVariantImages = (keys: string[], images: ImageDraft[]) =>
  shownImages(keys, images).map(({ key }, position) => ({
    ref: key,
    position,
  }));

export const variantImages = (
  keys: string[],
  images: ImageDraft[],
): ProductModel.variantImage[] =>
  shownImages(keys, images).map(({ id, key }, position) =>
    id ? { imageId: id, position } : { ref: key, position },
  );

export function variantImageEdits(
  before: string[],
  keys: string[],
  images: ImageDraft[],
): ProductModel.VariantImageEdits | undefined {
  const after = variantImages(keys, images);
  const linked = after.flatMap((image) => ("imageId" in image ? image : []));
  const edits = {
    create: after.filter(
      (image) => !("imageId" in image && before.includes(image.imageId)),
    ),
    update: linked.filter(
      ({ imageId, position }) =>
        before.includes(imageId) && before.indexOf(imageId) !== position,
    ),
    delete: before.filter(
      (id) => !linked.some(({ imageId }) => imageId === id),
    ),
  };
  return hasEdits(edits) ? edits : undefined;
}

const imageRule = standardSchema(imageFile)["~standard"];
function rejection(file: File) {
  const result = imageRule.validate(file);
  const message = "issues" in result ? result.issues?.[0]?.message : undefined;
  return message ? `${file.name}: ${message}` : undefined;
}

export function useObjectUrl(file?: File) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) {
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return file ? url : undefined;
}

const announcements = Accessibility.configure({
  announcements: {
    dragstart: ({ operation: { source } }: DragStartEvent) =>
      isSortable(source) ? `Picked up image ${source.index + 1}.` : undefined,
    dragover: ({ operation: { source } }: DragOverEvent) =>
      isSortable(source)
        ? `Image moved to position ${source.index + 1}.`
        : undefined,
    dragend: ({ canceled, operation: { source } }: DragEndEvent) => {
      if (!isSortable(source)) {
        return;
      }
      return canceled
        ? `Reorder cancelled: image back to position ${source.initialIndex + 1}.`
        : `Image dropped at position ${source.index + 1}${source.index ? "" : ", the cover"}.`;
    },
  },
});

export const imagesProblem = (
  images: ImageDraft[],
  status: ProductModel.productStatus,
) => {
  if (
    images.reduce((sum, { file }) => sum + (file?.size ?? 0), 0) >
    MAX_FILES_BYTES
  ) {
    return `The new images weigh more than ${MAX_FILES_BYTES / 1_000_000} MB together: save some of them first, then add the others.`;
  }
  return status === "PUBLISHED" && images.length === 0
    ? "Add an image to publish, or keep it as a draft."
    : undefined;
};

export function DraftImage({
  className,
  draft,
}: {
  className?: string;
  draft: ImageDraft;
}) {
  const src = useObjectUrl(draft.file) ?? draft.url;
  return src ? (
    <img
      alt=""
      className={className}
      decoding="async"
      height={512}
      src={src}
      width={512}
    />
  ) : null;
}

const ACTION =
  "bg-background/85 hover:bg-background size-8 rounded-full backdrop-blur-sm";

export function ImagesCard({
  description,
  disabled = false,
  error,
  onChange,
  value,
}: {
  description: string;
  disabled?: boolean;
  error?: string;
  onChange: (value: ImageDraft[]) => void;
  value: ImageDraft[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Images</CardTitle>
        <CardDescription>
          Up to {ProductModel.MAX_IMAGES_PER_PRODUCT}. {description}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ProductImages
          disabled={disabled}
          invalid={Boolean(error)}
          onChange={onChange}
          total={value.length}
          value={value}
        />
        <FieldError className="mt-3">{error}</FieldError>
      </CardContent>
    </Card>
  );
}

export function ProductImages({
  disabled = false,
  invalid = false,
  linked = false,
  onChange,
  total,
  value,
}: {
  disabled?: boolean;
  invalid?: boolean;
  linked?: boolean;
  onChange: (value: ImageDraft[]) => void;
  total: number;
  value: ImageDraft[];
}) {
  const add = (files: File[]) => {
    const room = ProductModel.MAX_IMAGES_PER_PRODUCT - total;
    const errors = files.map(rejection).filter(Boolean);
    if (errors.length || files.length > room) {
      toast.error(
        errors[0] ??
          `A product has at most ${ProductModel.MAX_IMAGES_PER_PRODUCT} images.`,
      );
      return;
    }
    onChange([
      ...value,
      ...files.map((file) => ({
        file,
        key: crypto.randomUUID(),
      })),
    ]);
  };
  const edit = (key: string, changes: Partial<ImageDraft>) =>
    onChange(
      value.map((draft) =>
        draft.key === key ? { ...draft, ...changes } : draft,
      ),
    );

  return (
    <DragDropProvider
      onDragEnd={({ canceled, operation: { source } }) => {
        if (!canceled && isSortable(source)) {
          onChange(arrayMove(value, source.initialIndex, source.index));
        }
      }}
      plugins={(defaults) => [...defaults, announcements]}
    >
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {value.map((draft, index) => (
          <ImageTile
            disabled={disabled}
            draft={draft}
            index={index}
            key={draft.key}
            linked={linked}
            onCover={() => onChange(arrayMove(value, index, 0))}
            onRemove={() =>
              onChange(value.filter(({ key }) => key !== draft.key))
            }
            onReplace={(file) => {
              const error = rejection(file);
              if (error) {
                toast.error(error);
                return;
              }
              edit(draft.key, { file });
            }}
          />
        ))}
        {total < ProductModel.MAX_IMAGES_PER_PRODUCT ? (
          <li className="relative">
            <label className="border-input text-muted-foreground hover:bg-accent/50 hover:text-foreground has-focus-visible:ring-ring/50 has-aria-invalid:border-destructive flex aspect-square flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed text-center text-xs transition-colors has-focus-visible:ring-3">
              <ImagePlusIcon className="size-5" />
              Add images
              <input
                accept="image/jpeg,image/png,image/webp"
                aria-invalid={invalid}
                aria-label="Add images"
                className="absolute inset-0 cursor-pointer opacity-0"
                multiple
                name="images"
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
  );
}

function ImageTile({
  disabled,
  draft,
  index,
  linked,
  onCover,
  onRemove,
  onReplace,
}: {
  disabled: boolean;
  draft: ImageDraft;
  index: number;
  linked: boolean;
  onCover: () => void;
  onRemove: () => void;
  onReplace: (file: File) => void;
}) {
  const { isDragging, ref } = useSortable({
    disabled,
    id: draft.key,
    index,
  });

  return (
    <li
      aria-label={`Image ${index + 1}${index ? "" : ", cover"}`}
      className={cn(
        "group bg-muted focus-visible:ring-ring/50 relative aspect-square touch-manipulation overflow-hidden rounded-lg border outline-none first:col-span-2 first:row-span-2 focus-visible:ring-3",
        disabled ? "cursor-default" : "cursor-grab",
        isDragging && "cursor-grabbing opacity-60 shadow-lg",
      )}
      ref={ref}
    >
      <DraftImage
        className="pointer-events-none size-full object-cover select-none"
        draft={draft}
      />
      {index ? null : <Badge className="absolute top-2 left-2">Cover</Badge>}
      <div className="absolute top-2 right-2 flex gap-1.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        {index ? (
          <Button
            aria-label="Set as cover"
            className={ACTION}
            onClick={onCover}
            size="icon"
            title="Set as cover"
            type="button"
            variant="ghost"
          >
            <StarIcon />
          </Button>
        ) : null}
        {linked ? null : (
          <label
            className={cn(
              buttonVariants({ size: "icon", variant: "ghost" }),
              ACTION,
              "has-focus-visible:ring-ring/50 cursor-pointer has-focus-visible:ring-3",
            )}
            title="Replace"
          >
            <RefreshCwIcon />
            <input
              accept="image/jpeg,image/png,image/webp"
              aria-label="Replace image"
              className="sr-only"
              onChange={(e) => {
                const [file] = e.target.files ?? [];
                if (file) {
                  onReplace(file);
                }
                e.target.value = "";
              }}
              type="file"
            />
          </label>
        )}
        <Button
          aria-label={linked ? "Take off this variant" : "Remove image"}
          className={cn(ACTION, linked ? undefined : "text-destructive")}
          onClick={onRemove}
          size="icon"
          title={linked ? "Take off this variant" : "Remove"}
          type="button"
          variant="ghost"
        >
          {linked ? <XIcon /> : <Trash2Icon />}
        </Button>
      </div>
    </li>
  );
}
