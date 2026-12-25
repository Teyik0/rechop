import { inSequence } from "../../shared";
import {
  InvalidImagePositions,
  ProductImageInUse,
  VariantImageExists,
  VariantImageNotFound,
  VariantImageUnknown,
} from "../errors";
import type * as ProductModel from "../model";
import { applyVariantImageEdits } from "../model";

interface Current {
  images: { id: string; position: number }[];
  variants: { id: string; images: ProductModel.linkedImage[] }[];
}

interface VariantOperations {
  create?: { images?: ProductModel.variantImage[] }[];
  delete?: string[];
  update?: { id: string; images?: ProductModel.VariantImageEdits }[];
}

const linkedIds = (images: ProductModel.variantImage[] = []) =>
  images.flatMap((image) => ("imageId" in image ? [image.imageId] : []));

export function variantImageProblems(
  { images, variants }: Current,
  { create = [], update = [] }: VariantOperations = {},
) {
  const known = new Set(images.map(({ id }) => id));
  const unknown = [
    ...create.flatMap((variant) => linkedIds(variant.images)),
    ...update.flatMap((variant) => linkedIds(variant.images?.create)),
  ].filter((id) => !known.has(id));
  return [
    ...(unknown.length ? [new VariantImageUnknown([...new Set(unknown)])] : []),
    ...update.flatMap(({ id, images: edits }) => {
      const saved = variants.find((variant) => variant.id === id);
      if (!(edits && saved)) {
        return [];
      }
      const shown = new Set(saved.images.map(({ imageId }) => imageId));
      const absent = [
        ...(edits.update ?? []).map(({ imageId }) => imageId),
        ...(edits.delete ?? []),
      ].filter((imageId) => !shown.has(imageId));
      const added = linkedIds(edits.create).filter((imageId) =>
        shown.has(imageId),
      );
      return [
        ...(absent.length ? [new VariantImageNotFound(id, absent)] : []),
        ...(added.length ? [new VariantImageExists(id, added)] : []),
      ];
    }),
  ];
}

export const remainingImages = (
  current: number,
  { create = [], delete: deleted = [] }: ProductModel.imageOperations = {},
) => current - deleted.length + create.length;

export function validateImages(
  { images, variants }: Current,
  iOps: ProductModel.imageOperations = {},
  vOps: VariantOperations = {},
) {
  const { create = [], update = [], delete: deleted = [] } = iOps;
  const moved = new Map(update.map(({ id, position }) => [id, position]));
  const kept = [
    ...images
      .filter(({ id }) => !deleted.includes(id))
      .map(({ id, position }) => ({ position: moved.get(id) ?? position })),
    ...create,
  ];
  if (!inSequence(kept)) {
    return new InvalidImagePositions(kept.length);
  }

  const edits = new Map(vOps.update?.map((op) => [op.id, op.images]));
  const shown = [
    ...variants
      .filter(({ id }) => !vOps.delete?.includes(id))
      .map(({ id, images: saved }) => ({
        id,
        label: id,
        images: applyVariantImageEdits(saved, edits.get(id)),
      })),
    ...(vOps.create ?? []).map((variant, index) => ({
      label: `${index + 1} of create`,
      images: variant.images ?? [],
    })),
  ];
  const holders = shown.filter((variant) =>
    linkedIds(variant.images).some((id) => deleted.includes(id)),
  );
  if (holders.length) {
    const held = new Set(
      holders.flatMap((variant) => linkedIds(variant.images)),
    );
    return new ProductImageInUse(
      holders,
      deleted.filter((id) => held.has(id)),
    );
  }
  const unordered = shown.find((variant) => !inSequence(variant.images));
  return unordered
    ? new InvalidImagePositions(unordered.images.length, unordered.label)
    : undefined;
}
