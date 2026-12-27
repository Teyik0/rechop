import {
  MAX_PHOTO_BYTES,
  PHOTO_REF,
} from "@rechop/server/modules/mcp/constants";
import type { UIMessage } from "@tanstack/ai/client";

import { shrunk } from "./photos";

const LONGEST_SIDE = 1200;

export interface ChatPhoto {
  key: string;
  src: string;
}

export interface AttachedPhoto {
  file: File;
  key: string;
}

export type PhotoOf = (ref: string) => AttachedPhoto;

export const photosOf = ({ id, parts, role }: UIMessage): ChatPhoto[] =>
  role === "user"
    ? parts.flatMap((part, index) =>
        part.type === "image" && part.source.type === "data"
          ? [
              {
                key: `${id}-${index}`,
                src: `data:${part.source.mimeType};base64,${part.source.value}`,
              },
            ]
          : [],
      )
    : [];

export const contentOf = (src: string) => {
  const [head = "", value = ""] = src.split(",");
  return { mimeType: head.slice("data:".length, head.indexOf(";")), value };
};

export const imagePart = ({ src }: ChatPhoto) => ({
  type: "image" as const,
  source: { type: "data" as const, ...contentOf(src) },
});

export const photoFinder =
  (photos: ChatPhoto[]): PhotoOf =>
  (ref) => {
    const photo = PHOTO_REF.test(ref)
      ? photos[Number(ref.slice("photo:".length)) - 1]
      : undefined;
    if (!photo) {
      throw new Error(
        `There is no ${ref}: this conversation holds ${photos.length} photos.`,
      );
    }
    const { mimeType, value } = contentOf(photo.src);
    const bytes = Uint8Array.from(
      atob(value),
      (character) => character.codePointAt(0) ?? 0,
    );
    return {
      key: photo.key,
      file: new File([bytes], "photo.jpg", { type: mimeType }),
    };
  };

export function withAttached<Draft extends { key: string }>(
  current: Draft[],
  refs: string[],
  photoOf: PhotoOf,
  max: number,
) {
  const added = refs
    .map(photoOf)
    .filter(({ key }) => !current.some((draft) => draft.key === key));
  if (current.length + added.length > max) {
    throw new Error(
      `At most ${max} images, and the form already holds ${current.length}: ask the user which ones to remove.`,
    );
  }
  return [...current, ...added];
}

export async function dataUrl(blob: Blob) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.addEventListener("load", () => resolve(String(reader.result)));
  reader.addEventListener("error", () => reject(reader.error));
  reader.readAsDataURL(blob);
  return await promise;
}

export const attachable = async (file: File, side = LONGEST_SIDE) => ({
  key: crypto.randomUUID(),
  src: await dataUrl(await shrunk(file, side, MAX_PHOTO_BYTES)),
});
