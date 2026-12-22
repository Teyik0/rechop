import { MAX_CDN_AGE_MINUTES } from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import type { MultiSizeUploadData } from "@rechop/server/lib/images";
import {
  claimUploads,
  enqueueImageCheck,
  uploadColumns,
} from "@rechop/server/lib/images";
import { eq, inArray, sql } from "drizzle-orm";

import { imageTable, variantImageTable } from "../../../../drizzle/schema";
import type { ImageResult, ImageSource } from "../../shared";
import { uploadSources } from "../../uploads";
import type * as ProductModel from "../model";
import { applyVariantImageEdits } from "../model";

type ImageRefs = Map<string, string>;

const sourceOf = (image: ProductModel.imageCreate): ImageSource =>
  "file" in image ? { file: image.file } : { url: image.url };

async function insertImages(
  tx: Tx,
  productId: string,
  images: ProductModel.imageCreate[],
  uploads: MultiSizeUploadData[],
): Promise<ImageRefs> {
  const rows = images.map(({ ref, position }, index) => ({
    ref,
    row: {
      ...uploadColumns(uploads[index] as MultiSizeUploadData),
      id: Bun.randomUUIDv7(),
      productId,
      position,
    },
  }));
  if (rows.length) {
    await tx.insert(imageTable).values(rows.map(({ row }) => row));
  }
  return new Map(
    rows.flatMap(({ ref, row }) => (ref ? [[ref, row.id] as const] : [])),
  );
}

async function updateImages(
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
  organizationId: string,
  name: string,
  { create = [], update = [] }: ProductModel.imageOperations = {},
) {
  const replaced = update.filter(({ file, url }) => file ?? url);
  const uploaded = await uploadSources(organizationId, name, [
    ...create.map(sourceOf),
    ...replaced,
  ]);
  if (uploaded instanceof Error) {
    return uploaded;
  }
  return {
    uploads: uploaded,
    replacements: new Map(
      replaced.map(({ id }, index) => [
        id,
        uploaded[create.length + index] as MultiSizeUploadData,
      ]),
    ),
  };
}

export async function writeImages(
  tx: Tx,
  productId: string,
  current: Pick<ImageResult, "id" | "keyThumb" | "keyMedium" | "keyLarge">[],
  {
    uploads,
    replacements,
  }: Exclude<Awaited<ReturnType<typeof uploadImages>>, Error>,
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.imageOperations = {},
) {
  if (uploads.length) {
    await claimUploads(tx, uploads);
  }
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
  await updateImages(tx, update, replacements);
  return await insertImages(tx, productId, create, uploads);
}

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
