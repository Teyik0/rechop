import type {
  MultiSizeUploadData,
  SizedImage,
} from "@rechop/server/lib/images";
import {
  convertImage,
  isUnreadable,
  uploadConverted,
} from "@rechop/server/lib/images";
import { overLimit } from "@rechop/server/lib/rate-limit";
import { fetchPublicFile } from "@rechop/server/lib/remote-file";

import {
  ImageUrlLimitReached,
  ImageUrlUnreachable,
  InvalidImage,
  UploadFailed,
} from "./errors";
import type { ImageSource } from "./shared";

const PARALLEL_SOURCES = 4;
const DOWNLOADS_MS = 45_000;

async function convertSource(
  { file, url }: ImageSource,
  deadline: AbortSignal,
) {
  if (file) {
    return await convertImage(file);
  }
  try {
    return await convertImage(await fetchPublicFile(url as string, deadline));
  } catch (error) {
    console.error(
      "Image download failed",
      new URL(url as string).origin,
      error,
    );
    return new ImageUrlUnreachable([url as string]);
  }
}

async function convertAll(sources: ImageSource[]) {
  const deadline = AbortSignal.timeout(DOWNLOADS_MS);
  const converted = new Map<number, SizedImage>();
  const unreachable = new Set<string>();
  const queue = [...sources.entries()];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, source] = next;
      // biome-ignore lint/performance/noAwaitInLoops: each worker holds one image in memory at a time
      const image = await convertSource(source, deadline);
      if (image instanceof ImageUrlUnreachable) {
        unreachable.add(image.urls[0] as string);
      } else {
        converted.set(index, image);
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: PARALLEL_SOURCES }, work));
  } catch (error) {
    queue.length = 0;
    if (isUnreadable(error)) {
      return new InvalidImage();
    }
    throw error;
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
