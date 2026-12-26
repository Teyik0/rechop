import type { languageCode } from "@rechop/server/modules/locales/model";
import { localeEntries } from "@rechop/server/modules/locales/model";
import { imageFile, MAX_FILES_BYTES } from "@rechop/server/modules/shared";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { standardSchema } from "@rechop/ui/lib/schema";

import type { Texts } from "../../../../../lib/locales";
import { hasEdits } from "../../../../../lib/locales";
import { lightened } from "../../../../../lib/photos";
import type { ImageDraft } from "../../../products/components/product-images";

export interface PhotoDraft extends ImageDraft {
  caption: Texts<string>;
}

export const photosOf = (gallery: StoreModel.galleryPhoto[]): PhotoDraft[] =>
  gallery.map(({ id, url, caption }) => ({ id, key: id, url, caption }));

export const withCaption = (
  caption: Texts<string>,
  code: languageCode,
  text: string,
): Texts<string> => {
  const { [code]: _, ...others } = caption;
  return text ? { ...others, [code]: text } : others;
};

const written = (caption: Texts<string>) =>
  localeEntries(caption).flatMap(([locale, text]) =>
    text.trim() ? [{ locale, caption: text.trim() }] : [],
  );

export const hasCaption = ({ caption }: PhotoDraft) =>
  written(caption).length > 0;

const captionEdits = (
  before: Texts<string>,
  after: Texts<string>,
  languages: languageCode[],
) => {
  const texts = written(after).filter(({ locale }) =>
    languages.includes(locale),
  );
  return {
    create: texts.filter(({ locale }) => before[locale] === undefined),
    update: texts.filter(
      ({ locale, caption }) =>
        before[locale] !== undefined && before[locale] !== caption,
    ),
    delete: localeEntries(before).flatMap(([code]) =>
      !languages.includes(code) || texts.some(({ locale }) => locale === code)
        ? []
        : [code],
    ),
  };
};

export function galleryEdits(
  saved: StoreModel.galleryPhoto[],
  photos: PhotoDraft[],
  languages: languageCode[],
): StoreModel.galleryEdits | undefined {
  const edits = {
    create: photos.flatMap(({ id, file, url, caption }, position) => {
      const { create: translations } = captionEdits({}, caption, languages);
      return id
        ? []
        : [
            {
              ...(file ? { file } : { url: url as string }),
              position,
              ...(translations.length > 0 && { translations }),
            },
          ];
    }),
    update: photos.flatMap(({ id, caption }, position) => {
      const photo = saved.find((other) => other.id === id);
      if (!photo) {
        return [];
      }
      const translations = captionEdits(photo.caption, caption, languages);
      const changes = {
        ...(photo.position !== position && { position }),
        ...(hasEdits(translations) && { translations }),
      };
      return Object.keys(changes).length ? [{ id: photo.id, ...changes }] : [];
    }),
    delete: saved.flatMap(({ id }) =>
      photos.some((photo) => photo.id === id) ? [] : [id],
    ),
  };
  return hasEdits(edits) ? edits : undefined;
}

const imageRule = standardSchema(imageFile)["~standard"];

export async function readyToSend(photos: PhotoDraft[]) {
  const ready: PhotoDraft[] = [];
  for (const photo of photos) {
    ready.push(
      photo.file
        ? // biome-ignore lint/performance/noAwaitInLoops: one full-size photo is decoded at a time
          { ...photo, file: await lightened(photo.file) }
        : photo,
    );
  }
  const files = ready.flatMap(({ file }) => file ?? []);
  for (const file of files) {
    const result = imageRule.validate(file);
    if ("issues" in result && result.issues) {
      return new Error(`${file.name}: ${result.issues[0]?.message}`);
    }
  }
  return files.reduce((sum, { size }) => sum + size, 0) > MAX_FILES_BYTES
    ? new Error(
        `The new photos weigh more than ${MAX_FILES_BYTES / 1_000_000} MB together: save some of them first, then add the others.`,
      )
    : ready;
}
