import type { Tx } from "@rechop/server/lib/db";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { eq } from "drizzle-orm";

import {
  imageCaptionTable,
  localeTable,
  storeTable,
} from "../../../../drizzle/schema";
import { VersionConflict } from "../../errors";
import { TranslationLocaleNotFound } from "../../locales/errors";
import type { Texts } from "../../locales/helpers/translations";
import {
  editProblems,
  replaceTexts,
  textByLocale,
} from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { editedLocales, localeEntries } from "../../locales/model";
import { unknownIds } from "../../products/validators/operations";
import type { ExpectedVersion } from "../../shared";
import { inSequence } from "../../shared";
import type { UploadedImages } from "../../uploads";
import { uploadImages, writeImages } from "../../uploads";
import { MAX_GALLERY_PHOTOS } from "../constants";
import {
  GalleryFull,
  InvalidPhotoPositions,
  PhotoNotFound,
  StoreNotFound,
} from "../errors";
import type * as StoreModel from "../model";

const NO_UPLOADS: UploadedImages = { uploads: [], replacements: new Map() };

async function readPhotos(tx: Tx, storeId: string) {
  const photos = await tx.query.image.findMany({
    columns: {
      id: true,
      position: true,
      keyThumb: true,
      keyMedium: true,
      keyLarge: true,
      urlMedium: true,
    },
    where: { storeId },
    orderBy: { position: "asc", id: "asc" },
    with: {
      captions: {
        columns: { locale: true, caption: true },
        orderBy: { locale: "asc" },
      },
    },
  });
  return photos.map(({ captions, ...photo }) => ({
    ...photo,
    caption: textByLocale(captions, "caption") as {
      [code in languageCode]?: string;
    },
  }));
}

type Photo = Awaited<ReturnType<typeof readPhotos>>[number];

export const readGallery = async (
  tx: Tx,
  storeId: string,
): Promise<StoreModel.galleryPhoto[]> =>
  (await readPhotos(tx, storeId)).map(
    ({ id, position, urlMedium, caption }) => ({
      id,
      position,
      url: urlMedium,
      caption,
    }),
  );

export async function publishedPhotos(
  tx: Tx,
  storeId: string,
  locale: languageCode,
): Promise<StoreModel.publicPhoto[]> {
  const photos = await tx.query.image.findMany({
    columns: { id: true, urlThumb: true, urlMedium: true, urlLarge: true },
    where: { storeId },
    orderBy: { position: "asc", id: "asc" },
    with: { captions: { columns: { caption: true }, where: { locale } } },
  });
  return photos.map(({ captions: [text], ...photo }) => ({
    ...photo,
    caption: text?.caption ?? null,
  }));
}

function galleryProblems(
  photos: Photo[],
  known: { code: languageCode }[],
  gallery: StoreModel.galleryEdits,
) {
  const { create = [], update = [], delete: deleted = [] } = gallery;
  const unknown = unknownIds(photos, gallery);
  const codes = new Set(known.map(({ code }) => code));
  const unspoken = [
    ...create.flatMap(({ translations = [] }) =>
      translations.map(({ locale }) => locale),
    ),
    ...update.flatMap(({ translations = {} }) => editedLocales(translations)),
  ].filter((code) => !codes.has(code));
  const moved = new Map(update.map(({ id, position }) => [id, position]));
  const kept = [
    ...photos
      .filter(({ id }) => !deleted.includes(id))
      .map(({ id, position }) => ({ position: moved.get(id) ?? position })),
    ...create,
  ];
  const misplaced =
    kept.length > MAX_GALLERY_PHOTOS
      ? [new GalleryFull(kept.length)]
      : [new InvalidPhotoPositions(kept.length)].filter(
          () => !inSequence(kept),
        );
  return [
    ...(unknown.length ? [new PhotoNotFound(unknown)] : misplaced),
    ...(unspoken.length
      ? [new TranslationLocaleNotFound("gallery", [...new Set(unspoken)])]
      : []),
    ...update.flatMap(({ id, translations }) => {
      const photo = photos.find((saved) => saved.id === id);
      return photo && translations
        ? editProblems(
            { field: "gallery", id, owner: `Photo ${id}` },
            photo.caption,
            translations,
          )
        : [];
    }),
  ];
}

const hasSource = ({ file, url }: { file?: File; url?: string }) =>
  Boolean(file ?? url);

export async function uploadGallery(
  organizationId: string,
  {
    storeId,
    gallery,
    expectedVersion,
  }: { storeId: string; gallery?: StoreModel.galleryEdits } & ExpectedVersion,
) {
  if (!(gallery?.create?.length || gallery?.update?.some(hasSource))) {
    return { gallery, problems: [], uploaded: NO_UPLOADS };
  }
  const refused = await withTenant(
    organizationId,
    async (tx) => {
      const [store] = await tx
        .select({ version: storeTable.version })
        .from(storeTable)
        .where(eq(storeTable.id, storeId));
      if (!store) {
        return new StoreNotFound();
      }
      return store.version === expectedVersion
        ? galleryProblems(
            await readPhotos(tx, storeId),
            await tx.select({ code: localeTable.code }).from(localeTable),
            gallery,
          )
        : new VersionConflict("store", expectedVersion, store.version);
    },
    SNAPSHOT,
  );
  if (refused instanceof Error) {
    return refused;
  }
  if (refused.length) {
    return { gallery, problems: refused, uploaded: NO_UPLOADS };
  }
  const uploaded = await uploadImages(organizationId, "gallery", gallery);
  return uploaded instanceof Error
    ? uploaded
    : { gallery, problems: [], uploaded };
}

type SentGallery = Exclude<Awaited<ReturnType<typeof uploadGallery>>, Error>;

export async function planGallery(
  tx: Tx,
  storeId: string,
  known: { code: languageCode }[],
  { gallery, problems, uploaded }: SentGallery,
) {
  const photos = gallery ? await readPhotos(tx, storeId) : [];
  return {
    gallery,
    photos,
    uploaded,
    problems:
      problems.length || !gallery
        ? problems
        : galleryProblems(photos, known, gallery),
  };
}

const captionTexts = (
  translations: { caption: string; locale: languageCode }[],
) => {
  const texts: Texts = {};
  for (const { locale, caption } of translations) {
    texts[locale] = caption;
  }
  return texts;
};

export async function writeGallery(
  tx: Tx,
  storeId: string,
  {
    gallery,
    photos,
    uploaded,
  }: Omit<Awaited<ReturnType<typeof planGallery>>, "problems">,
) {
  if (!gallery) {
    return false;
  }
  const { create = [], update = [], delete: deleted = [] } = gallery;
  const saved = new Map(photos.map((photo) => [photo.id, photo]));
  const moved = update.filter(
    ({ id, position = saved.get(id)?.position }) =>
      uploaded.replacements.has(id) || position !== saved.get(id)?.position,
  );
  const refs = await writeImages(tx, { storeId }, photos, uploaded, {
    create: create.map((photo, index) => ({ ...photo, ref: String(index) })),
    update: moved,
    delete: deleted,
  });
  const captions = [
    ...create.map(({ translations = [] }, index) => ({
      id: refs.get(String(index)) as string,
      texts: captionTexts(translations),
    })),
    ...update.map(({ id, translations = {} }) => ({
      id,
      texts: {
        ...captionTexts([
          ...(translations.create ?? []),
          ...(translations.update ?? []),
        ]),
        ...Object.fromEntries(
          (translations.delete ?? []).map((locale) => [locale, null]),
        ),
      } as Texts,
    })),
  ].filter(({ id, texts }) =>
    localeEntries(texts).some(
      ([locale, text]) => text !== (saved.get(id)?.caption[locale] ?? null),
    ),
  );
  await replaceTexts(
    tx,
    imageCaptionTable,
    imageCaptionTable.imageId,
    captions,
    async (rows) =>
      await tx.insert(imageCaptionTable).values(
        rows.map(({ edit, locale, text }) => ({
          imageId: edit.id,
          locale,
          caption: text,
        })),
      ),
  );
  return create.length + moved.length + deleted.length + captions.length > 0;
}
