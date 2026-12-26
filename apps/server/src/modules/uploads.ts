import { MAX_CDN_AGE_MINUTES } from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import type {
  MultiSizeUploadData,
  SizedImage,
} from "@rechop/server/lib/images";
import {
  claimUploads,
  convertImage,
  enqueueImageCheck,
  isUnreadable,
  uploadColumns,
  uploadConverted,
} from "@rechop/server/lib/images";
import { overLimit } from "@rechop/server/lib/rate-limit";
import { fetchPublicFile } from "@rechop/server/lib/remote-file";
import { eq, inArray, sql } from "drizzle-orm";

import { imageTable } from "../../drizzle/schema";
import {
  ImageUrlLimitReached,
  ImageUrlUnreachable,
  InvalidImage,
  UploadFailed,
} from "./errors";
import type { ImageResult, ImageSource } from "./shared";

export type ImageRefs = Map<string, string>;

type ImageOwner = { productId: string } | { storeId: string };

interface NewImage {
  file?: File;
  position: number;
  ref?: string;
  url?: string;
}

interface ImageEdits {
  create?: NewImage[];
  delete?: string[];
  update?: { file?: File; id: string; position?: number; url?: string }[];
}

const PARALLEL_SOURCES = 4;
const CONVERSIONS_MS = 45_000;

async function convertFile(file: File, deadline: AbortSignal) {
  if (deadline.aborted) {
    return new UploadFailed();
  }
  try {
    return await convertImage(file);
  } catch (error) {
    if (isUnreadable(error)) {
      return new InvalidImage(file.name);
    }
    throw error;
  }
}

async function convertUrl(url: string, deadline: AbortSignal) {
  try {
    return await convertImage(await fetchPublicFile(url, deadline));
  } catch (error) {
    console.error("Image download failed", new URL(url).origin, error);
    return new ImageUrlUnreachable([url]);
  }
}

async function convertAll(sources: ImageSource[]) {
  const deadline = AbortSignal.timeout(CONVERSIONS_MS);
  const converted = new Map<number, SizedImage>();
  const unreachable = new Set<string>();
  const queue = [...sources.entries()];
  let failed: InvalidImage | UploadFailed | undefined;
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, { file, url }] = next;
      // biome-ignore lint/performance/noAwaitInLoops: each worker holds one image in memory at a time
      const image = await (file
        ? convertFile(file, deadline)
        : convertUrl(url as string, deadline));
      if (image instanceof ImageUrlUnreachable) {
        unreachable.add(image.urls[0] as string);
      } else if (image instanceof Error) {
        failed ??= image;
        queue.length = 0;
      } else {
        converted.set(index, image);
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: PARALLEL_SOURCES }, work));
  } catch (error) {
    queue.length = 0;
    throw error;
  }
  if (failed) {
    return failed;
  }
  return unreachable.size
    ? new ImageUrlUnreachable([...unreachable])
    : sources.map((_, index) => converted.get(index) as SizedImage);
}

export async function uploadSources(
  organizationId: string,
  name: string,
  sources: ImageSource[],
): Promise<
  | MultiSizeUploadData[]
  | ImageUrlLimitReached
  | ImageUrlUnreachable
  | InvalidImage
  | UploadFailed
> {
  if (!sources.length) {
    return [];
  }
  const remote = sources.filter(({ url }) => url).length;
  const limited = remote
    ? await overLimit("image-url:organization", organizationId, remote)
    : undefined;
  if (limited) {
    return new ImageUrlLimitReached(limited.max, limited.resetAt);
  }
  const converted = await convertAll(sources);
  if (converted instanceof Error) {
    return converted;
  }
  return (await uploadConverted(name, converted)) ?? new UploadFailed();
}

export async function uploadImages(
  organizationId: string,
  name: string,
  { create = [], update = [] }: ImageEdits = {},
) {
  const replaced = update.filter(({ file, url }) => file ?? url);
  const uploaded = await uploadSources(organizationId, name, [
    ...create,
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

export type UploadedImages = Exclude<
  Awaited<ReturnType<typeof uploadImages>>,
  Error
>;

async function insertImages(
  tx: Tx,
  owner: ImageOwner,
  images: NewImage[],
  uploads: MultiSizeUploadData[],
): Promise<ImageRefs> {
  const rows = images.map(({ ref, position }, index) => ({
    ref,
    row: {
      ...uploadColumns(uploads[index] as MultiSizeUploadData),
      ...owner,
      id: Bun.randomUUIDv7(),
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
  images: NonNullable<ImageEdits["update"]>,
  replacements: UploadedImages["replacements"],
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

export async function writeImages(
  tx: Tx,
  owner: ImageOwner,
  current: Pick<ImageResult, "id" | "keyThumb" | "keyMedium" | "keyLarge">[],
  { uploads, replacements }: UploadedImages,
  { create = [], update = [], delete: deleted = [] }: ImageEdits = {},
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
  return await insertImages(tx, owner, create, uploads);
}
