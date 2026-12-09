import { MAX_CDN_AGE_MINUTES } from "@spice-world/server/lib/cdn";
import type { Tx } from "@spice-world/server/lib/db";
import type { MultiSizeUploadData } from "@spice-world/server/lib/images";
import {
  claimUploads,
  enqueueImageCheck,
  uploadColumns,
  uploadFiles,
} from "@spice-world/server/lib/images";
import { eq, inArray, sql } from "drizzle-orm";

import { imageTable } from "../../../../drizzle/schema";
import { uploadFileErrStatus } from "../../shared";
import type { ImageResult } from "../../shared";
import type * as ProductModel from "../model";

export async function insertImages(
  tx: Tx,
  productId: string,
  images: NonNullable<ProductModel.imageOperations["create"]>,
  uploads: MultiSizeUploadData[],
) {
  if (images.length) {
    await tx.insert(imageTable).values(
      images.map(({ position }, index) => ({
        ...uploadColumns(uploads[index] as MultiSizeUploadData),
        id: Bun.randomUUIDv7(),
        productId,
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
  for (const { id, position } of images) {
    const upload = replacements.get(id);
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(imageTable)
      .set({
        ...(upload && uploadColumns(upload)),
        position,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(imageTable.id, id));
  }
}

export async function uploadImages(
  name: string,
  iOps: ProductModel.imageOperations = {},
) {
  const created = iOps.create ?? [];
  const updated = iOps.update ?? [];
  const replaced = updated.flatMap(({ id, file }) =>
    file ? [{ id, file }] : [],
  );
  const files = [...created, ...replaced].map(({ file }) => file);
  const { data: uploads, error } = files.length
    ? await uploadFiles(name, files)
    : { data: [], error: null };
  if (error || uploads?.length !== files.length) {
    return uploadFileErrStatus(error);
  }
  return {
    uploads,
    replacements: new Map(
      replaced.map((image, index) => [
        image.id,
        uploads[created.length + index] as MultiSizeUploadData,
      ]),
    ),
  };
}

export async function writeImages(
  tx: Tx,
  productId: string,
  current: Pick<ImageResult, "id" | "keyThumb" | "keyMedium" | "keyLarge">[],
  iOps: ProductModel.imageOperations | undefined,
  {
    uploads,
    replacements,
  }: Exclude<Awaited<ReturnType<typeof uploadImages>>, Error>,
) {
  if (uploads.length) {
    await claimUploads(tx, uploads);
  }
  const deleted = iOps?.delete ?? [];
  await enqueueImageCheck(
    tx,
    current
      .filter(
        (image) => deleted.includes(image.id) || replacements.has(image.id),
      )
      .flatMap((image) => [image.keyThumb, image.keyMedium, image.keyLarge]),
    MAX_CDN_AGE_MINUTES,
  );
  if (deleted.length) {
    await tx.delete(imageTable).where(inArray(imageTable.id, deleted));
  }
  await updateImages(tx, iOps?.update ?? [], replacements);
  await insertImages(tx, productId, iOps?.create ?? [], uploads);
}
