import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import { ImagePlusIcon } from "lucide-react";

import { plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { ImageDraft } from "./product-images";
import { DraftImage, ProductImages, shownImages } from "./product-images";

export function VariantImages({
  disabled = false,
  images,
  name,
  onChange,
  onImages,
  value,
}: {
  disabled?: boolean;
  images: ImageDraft[];
  name: string;
  onChange: (keys: string[]) => void;
  onImages: (images: ImageDraft[]) => void;
  value: string[];
}) {
  const shown = shownImages(value, images);
  const others = images.filter(({ key }) => !value.includes(key));
  const [cover = images[0]] = shown;
  const count = shown.length
    ? m.products_images_count(plural(shown.length))
    : m.products_images_own_none();
  const change = (next: ImageDraft[]) => {
    const known = new Set(images.map(({ key }) => key));
    const added = next.filter(({ key }) => !known.has(key));
    if (added.length) {
      onImages([...images, ...added]);
    }
    onChange(next.map(({ key }) => key));
  };
  return (
    <Dialog>
      <DialogTrigger
        aria-label={m.products_images_of_count({ images: count, name })}
        className="border-input text-muted-foreground hover:border-ring focus-visible:ring-ring/50 relative flex size-8 items-center justify-center rounded-md border outline-none focus-visible:ring-3 disabled:pointer-events-none"
        disabled={disabled}
        title={m.products_images_title({ images: count })}
        type="button"
      >
        {cover ? (
          <DraftImage
            className={`size-full rounded-[5px] object-cover ${shown.length ? "" : "opacity-35"}`}
            draft={cover}
          />
        ) : (
          <ImagePlusIcon className="size-4" />
        )}
        {shown.length > 1 ? (
          <span className="bg-foreground text-background absolute -right-1.5 -bottom-1.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 tabular-nums">
            {shown.length}
          </span>
        ) : null}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="first-letter:uppercase">
            {m.products_images_of({ name })}
          </DialogTitle>
          <DialogDescription>
            {shown.length
              ? m.products_images_variant_order()
              : m.products_images_variant_none()}
          </DialogDescription>
        </DialogHeader>
        <ProductImages
          linked
          onChange={change}
          total={images.length}
          value={shown}
        />
        {others.length ? (
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">
              {m.products_images_others()}
            </h3>
            <ul className="grid grid-cols-5 gap-2 sm:grid-cols-6">
              {others.map((draft) => (
                <li key={draft.key}>
                  <button
                    aria-label={m.products_image_show({
                      name,
                      number: images.indexOf(draft) + 1,
                    })}
                    className="hover:border-ring focus-visible:ring-ring/50 block aspect-square w-full overflow-hidden rounded-md border outline-none focus-visible:ring-3"
                    onClick={() => change([...shown, draft])}
                    type="button"
                  >
                    <DraftImage
                      className="size-full object-cover"
                      draft={draft}
                    />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
