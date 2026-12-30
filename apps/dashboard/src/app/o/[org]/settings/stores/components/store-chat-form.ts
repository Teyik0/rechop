import type { languageCode } from "@rechop/server/modules/locales/model";
import {
  localeCode,
  localeEntries,
  localized,
  MAX_LOCALES,
} from "@rechop/server/modules/locales/model";
import { PHOTO_REF } from "@rechop/server/modules/mcp/constants";
import { photoRef } from "@rechop/server/modules/mcp/model";
import { currency } from "@rechop/server/modules/price-lists/model";
import { imageLink, t } from "@rechop/server/modules/shared";
import { MAX_GALLERY_PHOTOS } from "@rechop/server/modules/stores/constants";
import { handleOf } from "@rechop/server/modules/stores/handle";
import * as StoreModel from "@rechop/server/modules/stores/model";
import type { UnwrapSchema } from "elysia";

import type { PhotoOf } from "../../../../../../lib/chat-photos";
import type { PriceList } from "../../../../../../lib/prices";
import { m } from "../../../../../../paraglide/messages";
import type { PhotoDraft } from "./gallery-draft";
import { withCaption } from "./gallery-draft";
import type { SavedStore, StoreFields } from "./store-draft";
import { chosenPrices, startingPrices } from "./store-draft";

const form = {
  name: StoreModel.storeName,
  locales: t.Array(localeCode, {
    minItems: 1,
    maxItems: MAX_LOCALES,
    uniqueItems: true,
  }),
  defaultLocale: localeCode,
  prices: StoreModel.storePrices,
  assortment: StoreModel.assortment,
  addLocations: StoreModel.soldLocations,
  removeLocations: StoreModel.soldLocations,
};

const photoNumber = t.Integer({
  minimum: 1,
  maximum: MAX_GALLERY_PHOTOS,
  description: "Its number in the gallery as the form shows it, from 1.",
});

const savedForm = t.ObjectClosed({
  ...form,
  locations: StoreModel.storeLocations,
  photos: t.Array(
    t.ObjectClosed({
      photo: photoNumber,
      caption: t.Optional(localized(t.Nullable(StoreModel.caption))),
      moveTo: t.Optional(photoNumber),
    }),
    { maxItems: MAX_GALLERY_PHOTOS },
  ),
  addPhotos: t.Array(
    t.ObjectClosed({
      url: t.Union([imageLink, photoRef]),
      caption: t.Optional(localized(StoreModel.caption)),
    }),
    { maxItems: MAX_GALLERY_PHOTOS },
  ),
  removePhotos: t.Array(photoNumber, { maxItems: MAX_GALLERY_PHOTOS }),
});

const newForm = t.ObjectClosed({
  ...form,
  locations: StoreModel.soldLocations,
  newLocation: t.Nullable(StoreModel.newLocation),
  handle: StoreModel.handle,
  currency,
});
export type StoreForm = UnwrapSchema<typeof newForm> &
  UnwrapSchema<typeof savedForm>;

export const storeFormTool = {
  name: "fill_store_form",
  starter: {
    label: m.chat_start_store,
    prompt: m.chat_start_store_prompt,
  },
  description:
    'Fill the store form open in the dashboard: it is already on its store, so send only the fields to change, never a storeId, and read no store first. On a saved store it also holds the photos of its gallery: a request about "photo 3" is about this form. It does not save: the user reviews and saves it, so never call create_store or update_store for what this form holds. handle, currency and newLocation exist only on a new store; the handle follows the name unless given, and can never be changed once saved. locales is the whole list of languages the store serves, each one live (list_languages), and defaultLocale one of them. Send prices only when the user speaks of prices: a new store otherwise shares those of the first store in its currency, if any. { shareWith: storeId } is the same prices as another store in the same currency, a price set in one being then set in both; { copyFrom: storeId } only when the user asks for a copy or for prices of its own, starting from that store\'s, or, with the store\'s own id, stops sharing and keeps its prices; {} starts without any price, for a new store. Store ids come from list_stores. assortment: ALL sells every product it prices, SELECTED only the ones added to it later on Products. addLocations, removeLocations, locations and newLocation say whose stock it sells, sent only when the user says where its stock is, with ids from list_locations. To also sell from a location, send addLocations: it goes last, and the others stay as the form holds them, even not saved yet; removeLocations takes one away the same way. Send locations, the whole list by priority, only when the user names every location to sell from or gives their order: it replaces what the form holds. A saved store keeps at least one. newLocation is the name of a location that does not exist yet, created with the store when the user saves, so never call create_location for it. adding one with newLocation alone unticks the others: send addLocations too to also sell their stock. Sending newLocation again renames it, and null removes it. Shipping rates are not in this form: they are set on Settings > Shipping once the store exists. On a saved store, the form also holds its gallery, the photos its website can show, numbered from 1 as in the result: photos: [{ photo: 3, caption: { fr: "La terrasse" }, moveTo: 1 }] writes the caption of photo 3 and moves it first; send only the languages to write, and null to remove one. addPhotos: [{ url, caption }] adds photos at the end, each from a public https address or by the label of a photo the user attached in this conversation, such as url: "photo:1", which you see and caption yourself; removePhotos takes some away, once the others have moved. The numbers of the user are those on the screen: use them as they are, without reading the store first. Every number is the one shown before this call. You cannot see the photos already there: write what the user says they show, translated into every language of the store, and never guess; ask when they did not say. The result shows what the form now holds, its photos numbered again in their new order: when that order is the one asked for, the work is done.',
};

export const storeFormSchema = (saved: boolean) =>
  saved ? savedForm : newForm;

function soldFrom(
  {
    addLocations: added = [],
    locations,
    newLocation,
    removeLocations: removed = [],
  }: Partial<StoreForm>,
  current: StoreFields,
  known: string[],
  store?: SavedStore,
) {
  const missing = [...(locations ?? []), ...added, ...removed].filter(
    (id) => !known.includes(id),
  );
  if (missing.length) {
    throw new Error(
      `No location ${missing.join(", ")}: take one from list_locations${store ? "" : ", or send newLocation, a name, to create one"}.`,
    );
  }
  const kept =
    locations ??
    (newLocation && current.newLocation === undefined ? [] : current.locations);
  const sells = [...new Set([...kept, ...added])].filter(
    (id) => !removed.includes(id),
  );
  if (store && removed.length && !sells.length) {
    throw new Error(
      "A saved store sells from at least one location: add another one in the same call.",
    );
  }
  return sells;
}

const photoAt = (gallery: PhotoDraft[], number: number) => {
  const photo = gallery[number - 1];
  if (!photo) {
    throw new Error(
      `No photo ${number}: the gallery has ${gallery.length} photos, numbered from 1.`,
    );
  }
  return photo;
};

function hungPhotos(
  {
    addPhotos = [],
    photos = [],
    removePhotos = [],
  }: Pick<Partial<StoreForm>, "addPhotos" | "photos" | "removePhotos">,
  current: PhotoDraft[],
  languages: languageCode[],
  photoOf: PhotoOf,
) {
  const unspoken = [...photos, ...addPhotos]
    .flatMap(({ caption = {} }) => localeEntries(caption))
    .flatMap(([code, text]) =>
      text === null || languages.includes(code) ? [] : [code],
    );
  if (unspoken.length) {
    throw new Error(
      `The organization has no language ${[...new Set(unspoken)].join(", ")}: write captions in ${languages.join(", ")}.`,
    );
  }
  const captions = new Map<string, PhotoDraft["caption"]>();
  for (const { photo, caption = {} } of photos) {
    const draft = photoAt(current, photo);
    let texts = captions.get(draft.key) ?? draft.caption;
    for (const [code, text] of localeEntries(caption)) {
      texts = withCaption(texts, code, text ?? "");
    }
    captions.set(draft.key, texts);
  }
  const moves = photos
    .flatMap(({ photo, moveTo }) =>
      moveTo ? [{ draft: photoAt(current, photo), moveTo }] : [],
    )
    .toSorted((a, b) => a.moveTo - b.moveTo);
  if (new Set(moves.map(({ draft }) => draft.key)).size < moves.length) {
    throw new Error("A photo moves once: send a single moveTo for it.");
  }
  const next = current.filter(
    ({ key }) => !moves.some(({ draft }) => draft.key === key),
  );
  for (const { draft, moveTo } of moves) {
    photoAt(current, moveTo);
    next.splice(moveTo - 1, 0, draft);
  }
  const removed = new Set(
    removePhotos.map((number) => photoAt(current, number).key),
  );
  const kept = next.filter(({ key }) => !removed.has(key));
  const gallery = new Map(
    kept.map((draft) => [
      draft.key,
      { ...draft, caption: captions.get(draft.key) ?? draft.caption },
    ]),
  );
  for (const { url, caption } of addPhotos) {
    const added = PHOTO_REF.test(url)
      ? photoOf(url)
      : { key: crypto.randomUUID(), url };
    const known = gallery.get(added.key);
    gallery.set(added.key, {
      ...(known ?? added),
      caption: caption ?? known?.caption ?? {},
    });
  }
  if (gallery.size > MAX_GALLERY_PHOTOS) {
    throw new Error(
      `A gallery holds at most ${MAX_GALLERY_PHOTOS} photos: remove some first.`,
    );
  }
  return [...gallery.values()];
}

export const shownStore = ({ gallery, ...values }: StoreFields) => ({
  ...values,
  gallery: gallery.map(({ caption }, index) => ({
    photo: index + 1,
    caption,
  })),
});

export function filledStore(
  fields: Partial<StoreForm>,
  current: StoreFields,
  {
    languages,
    lists,
    live,
    locations: known,
    photoOf,
    store,
  }: {
    languages: languageCode[];
    lists: PriceList[];
    live: languageCode[];
    locations: string[];
    photoOf: PhotoOf;
    store?: SavedStore;
  },
): Partial<StoreFields> {
  const {
    addLocations,
    addPhotos,
    locales,
    locations,
    newLocation,
    photos,
    prices,
    removeLocations,
    removePhotos,
    ...rest
  } = fields;
  const offline = locales?.filter((code) => !live.includes(code)) ?? [];
  if (offline.length) {
    throw new Error(
      `Not live: ${offline.join(", ")}. A store serves only live languages: put them live with update_language first.`,
    );
  }
  const sold = fields.currency ?? current.currency;
  const served = live.filter((code) => (locales ?? []).includes(code));
  const [first] = served;
  const offered = first ? served : current.locales;
  if (fields.defaultLocale && !offered.includes(fields.defaultLocale)) {
    throw new Error(
      `The store does not serve ${fields.defaultLocale}: defaultLocale is one of ${offered.join(", ")}, or add it to locales.`,
    );
  }
  const sells = soldFrom(
    { addLocations, locations, newLocation, removeLocations },
    current,
    known,
    store,
  );
  const followsName =
    !store && fields.name && current.handle === handleOf(current.name);
  return {
    ...(followsName && { handle: handleOf(fields.name ?? "") }),
    ...(sold !== current.currency && { prices: startingPrices(lists, sold) }),
    ...(first && {
      locales: served,
      ...(!served.includes(current.defaultLocale) && { defaultLocale: first }),
    }),
    ...(sells.join() !== current.locations.join() && { locations: sells }),
    ...rest,
    ...(newLocation !== undefined && { newLocation: newLocation ?? undefined }),
    ...((addPhotos ?? photos ?? removePhotos) && {
      gallery: hungPhotos(
        { addPhotos, photos, removePhotos },
        current.gallery,
        languages,
        photoOf,
      ),
    }),
    ...(prices && { prices: chosenPrices(prices, sold, lists, store) }),
  };
}
