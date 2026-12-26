import type { Tx } from "@rechop/server/lib/db";
import { inArray } from "drizzle-orm";

import { variantImageTable } from "../../../../drizzle/schema";
import type { ImageRefs } from "../../uploads";
import type * as ProductModel from "../model";
import { applyVariantImageEdits } from "../model";

export async function linkImages(
  tx: Tx,
  productId: string,
  variants: { id: string; images?: ProductModel.variantImage[] }[],
  refs: ImageRefs,
) {
  const links = variants.flatMap(({ id, images = [] }) =>
    images.map((image) => ({
      variantId: id,
      productId,
      imageId: "ref" in image ? (refs.get(image.ref) as string) : image.imageId,
      position: image.position,
    })),
  );
  if (links.length) {
    await tx.insert(variantImageTable).values(links);
  }
}

export async function relinkImages(
  tx: Tx,
  productId: string,
  current: { id: string; images: ProductModel.linkedImage[] }[],
  refs: ImageRefs,
  updates: { id: string; images?: ProductModel.VariantImageEdits }[] = [],
) {
  const edits = new Map(
    updates.flatMap(({ id, images }) => (images ? [[id, images]] : [])),
  );
  const edited = current.flatMap(({ id, images }) =>
    edits.has(id)
      ? [{ id, images: applyVariantImageEdits(images, edits.get(id)) }]
      : [],
  );
  if (edited.length) {
    await tx.delete(variantImageTable).where(
      inArray(
        variantImageTable.variantId,
        edited.map(({ id }) => id),
      ),
    );
    await linkImages(tx, productId, edited, refs);
  }
}
