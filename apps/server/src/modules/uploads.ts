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
