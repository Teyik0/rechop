import type { Tx } from "@spice-world/server/lib/db";
import type { MultiSizeUploadData } from "@spice-world/server/lib/images";
import { uploadColumns } from "@spice-world/server/lib/images";
import { eq, sql } from "drizzle-orm";

import { imageTable } from "../../../../drizzle/schema";
import type * as ProductModel from "../model";

export async function insertImages(
  tx: Tx,
  productId: string,
  images: NonNullable<ProductModel.imageOperations["create"]>,
  uploads: MultiSizeUploadData[],
) {
  if (images.length) {
    await tx.insert(imageTable).values(
      images.map(({ altText, position }, index) => ({
        ...uploadColumns(uploads[index] as MultiSizeUploadData),
        id: Bun.randomUUIDv7(),
        productId,
        altText,
        position,
      })),
    );
  }
}

export async function updateImages(
  tx: Tx,
  images: NonNullable<ProductModel.imageOperations["update"]>,
  replacements: Map<string, MultiSizeUploadData>,
) {
  for (const { id, altText, position } of images) {
    const upload = replacements.get(id);
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(imageTable)
      .set({
        ...(upload && uploadColumns(upload)),
        altText,
        position,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(imageTable.id, id));
  }
}
