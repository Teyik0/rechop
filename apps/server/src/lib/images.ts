import { setTimeout } from "node:timers/promises";

import { env } from "@rechop/server/lib/env";
import { and, gt, inArray, isNull, sql } from "drizzle-orm";
import { UTApi, UTFile } from "uploadthing/server";
import type { UploadedFileData, UploadFileResult } from "uploadthing/types";

import { imageDeletionTable } from "../../drizzle/schema";
import { db, rowColumn } from "./db";

export const CLEANUP_LEASE_MINUTES = 5;

/** Queue keys to be checked after the delay: deleted from UploadThing unless still referenced by "Image". */
export const enqueueImageCheck = (
  exec: Pick<typeof db, "insert">,
  keys: string[],
  delayMinutes = 0,
) =>
  keys.length > 0
    ? exec
        .insert(imageDeletionTable)
        .values(
          keys.map((fileKey) => ({
            fileKey,
            notBefore: sql`statement_timestamp() + ${delayMinutes}::int * interval '1 minute'`,
          })),
        )
        .onConflictDoUpdate({
          target: imageDeletionTable.fileKey,
          set: {
            notBefore: rowColumn("excluded", imageDeletionTable.notBefore),
          },
        })
    : undefined;

/**
 * Claims uploads for the current transaction. Throws (→ rollback) when the cleanup already took
 * a key, so a committed "Image" never references a deleted file. Call it right before the write
 * that references the keys: an early return commits the transaction, and the claim with it.
 */
export async function claimUploads(
  tx: Pick<typeof db, "delete">,
  uploads: MultiSizeUploadData[],
) {
  const keys = uploads.flatMap((u) => [u.thumb.key, u.medium.key, u.large.key]);
  const claimed = await tx
    .delete(imageDeletionTable)
    .where(
      and(
        inArray(imageDeletionTable.fileKey, keys),
        gt(imageDeletionTable.notBefore, sql`statement_timestamp()`),
        isNull(imageDeletionTable.leasedUntil),
      ),
    )
    .returning({ fileKey: imageDeletionTable.fileKey });
  if (claimed.length !== keys.length) {
    throw new Error("Upload expired before commit");
  }
}

type UTFetch = NonNullable<
  NonNullable<ConstructorParameters<typeof UTApi>[0]>["fetch"]
>;

async function fetchPatiently(
  input: string | URL | Request,
  init?: RequestInit,
) {
  const timeout = AbortSignal.timeout(60_000);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeout])
    : timeout;
  let response = await fetch(input, { ...init, signal });
  while (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after")) || 1;
    // biome-ignore lint/performance/noAwaitInLoops: each try waits for the delay the last one was given
    await response.body?.cancel();
    await setTimeout(seconds * 1000, undefined, { signal });
    response = await fetch(input, { ...init, signal });
  }
  return response;
}

export const utapi = new UTApi({
  token: env.UPLOADTHING_TOKEN,
  defaultKeyType: "customId",
  fetch: fetchPatiently as unknown as UTFetch,
});

export const storedImagePattern = () => {
  try {
    const { appId } = JSON.parse(
      Buffer.from(env.UPLOADTHING_TOKEN, "base64").toString(),
    ) as { appId: string };
    return `^https://${appId}\\.ufs\\.sh/f/[A-Za-z0-9_-]+$`;
  } catch {
    return "^$";
  }
};

// Image size configurations for multi-size upload
const IMAGE_SIZES = {
  large: { quality: 85, width: 1200 },
  medium: { quality: 80, width: 500 },
  thumb: { quality: 75, width: 128 },
} as const;

const SIZES = ["thumb", "medium", "large"] as const;

type ImageSize = keyof typeof IMAGE_SIZES;

const MAX_PIXELS = 50_000_000;
const MAX_SIDE = 20_000;
const PARALLEL_UPLOADS = 8;
const UPLOADS_MS = 40_000;

export interface MultiSizeUploadData {
  large: UploadedFileData;
  medium: UploadedFileData;
  thumb: UploadedFileData;
}

export const uploadColumns = ({
  thumb,
  medium,
  large,
}: MultiSizeUploadData) => ({
  keyThumb: thumb.key,
  urlThumb: thumb.ufsUrl,
  keyMedium: medium.key,
  urlMedium: medium.ufsUrl,
  keyLarge: large.key,
  urlLarge: large.ufsUrl,
});

export type SizedImage = Record<ImageSize, Blob>;

const resized = (source: Blob, size: ImageSize) => {
  const { width, quality } = IMAGE_SIZES[size];
  return source
    .image({ maxPixels: MAX_PIXELS })
    .resize(width, width, { fit: "inside" })
    .webp({ quality })
    .blob();
};

let freePixels = MAX_PIXELS;
const waiting: { pixels: number; start: () => void }[] = [];

const admit = () => {
  let [next] = waiting;
  while (next && next.pixels <= freePixels) {
    waiting.shift();
    freePixels -= next.pixels;
    next.start();
    [next] = waiting;
  }
};

export async function convertImage(source: Blob): Promise<SizedImage> {
  const { width, height } = await source.image().metadata();
  if (Math.max(width, height) > MAX_SIDE) {
    throw Object.assign(new Error("Image is too wide or too tall"), {
      code: "ERR_IMAGE_TOO_MANY_PIXELS",
    });
  }
  const pixels = Math.min(width * height, MAX_PIXELS);
  const { promise, resolve: start } = Promise.withResolvers<void>();
  waiting.push({ pixels, start });
  admit();
  await promise;
  try {
    const large = await resized(source, "large");
    const [medium, thumb] = await Promise.all([
      resized(large, "medium"),
      resized(large, "thumb"),
    ]);
    return { large, medium, thumb };
  } finally {
    freePixels += pixels;
    admit();
  }
}

export const isUnreadable = (error: unknown) =>
  Boolean((error as { code?: string }).code?.startsWith("ERR_IMAGE_"));

export async function uploadConverted(
  name: string,
  images: SizedImage[],
): Promise<MultiSizeUploadData[] | undefined> {
  const slug = name.toLowerCase().replace(/\s+/gu, "-");
  const files = images.flatMap((image, index) =>
    SIZES.map(
      (size) =>
        new UTFile([image[size]], `${slug}-${index}-${size}.webp`, {
          customId: Bun.randomUUIDv7(),
          type: image[size].type,
        }) as UTFile & { customId: string },
    ),
  );
  // Orphan by default, queued before upload: only a claim by a committed transaction keeps a file.
  await enqueueImageCheck(
    db,
    files.map(({ customId }) => customId),
    15, // longer than any upload, so the cleanup cannot delete files before their claim
  );
  let results: UploadFileResult[] = [];
  try {
    results = await utapi.uploadFiles(files, {
      concurrency: PARALLEL_UPLOADS,
      signal: AbortSignal.timeout(UPLOADS_MS),
    });
  } catch (error) {
    console.error("Image upload failed", error);
  }
  const errors = results.filter(({ error }) => error);
  if (errors.length || results.length !== files.length) {
    console.error("Image upload failed", errors);
    return;
  }
  const stored = (index: number) => ({
    ...(results[index]?.data as UploadedFileData),
    key: files[index]?.customId as string,
  });
  return images.map((_, image) => ({
    thumb: stored(image * SIZES.length),
    medium: stored(image * SIZES.length + 1),
    large: stored(image * SIZES.length + 2),
  }));
}
