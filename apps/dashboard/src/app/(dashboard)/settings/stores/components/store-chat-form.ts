import type { languageCode } from "@rechop/server/modules/locales/model";
import { localeCode, MAX_LOCALES } from "@rechop/server/modules/locales/model";
import { currency } from "@rechop/server/modules/price-lists/model";
import { t } from "@rechop/server/modules/shared";
import * as StoreModel from "@rechop/server/modules/stores/model";
import type { UnwrapSchema } from "elysia";

import { handleOf } from "../../../../../lib/handle";
import type { PriceList } from "../../../../../lib/prices";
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

const savedForm = t.ObjectClosed({
  ...form,
  locations: StoreModel.storeLocations,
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
    label: "Fill this store form",
    prompt: "Fill the store form: ",
  },
  description:
    "Fill the store form open in the dashboard: it is already on its store, so send only the fields to change, never a storeId. It does not save: the user reviews and saves it, so never call create_store or update_store for what this form holds. handle, currency and newLocation exist only on a new store; the handle follows the name unless given, and can never be changed once saved. locales is the whole list of languages the store serves, each one live (list_languages), and defaultLocale one of them. Send prices only when the user speaks of prices: a new store otherwise shares those of the first store in its currency, if any. { shareWith: storeId } is the same prices as another store in the same currency, a price set in one being then set in both; { copyFrom: storeId } only when the user asks for a copy or for prices of its own, starting from that store's, or, with the store's own id, stops sharing and keeps its prices; {} starts without any price, for a new store. Store ids come from list_stores. assortment: ALL sells every product it prices, SELECTED only the ones added to it later on Products. addLocations, removeLocations, locations and newLocation say whose stock it sells, sent only when the user says where its stock is, with ids from list_locations. To also sell from a location, send addLocations: it goes last, and the others stay as the form holds them, even not saved yet; removeLocations takes one away the same way. Send locations, the whole list by priority, only when the user names every location to sell from or gives their order: it replaces what the form holds. A saved store keeps at least one. newLocation is the name of a location that does not exist yet, created with the store when the user saves, so never call create_location for it. adding one with newLocation alone unticks the others: send addLocations too to also sell their stock. Sending newLocation again renames it, and null removes it. Shipping rates are not in this form: they are set on Settings > Shipping once the store exists. The result shows what the form now holds.",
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

export function filledStore(
  fields: Partial<StoreForm>,
  current: StoreFields,
  {
    lists,
    live,
    locations: known,
    store,
  }: {
    lists: PriceList[];
    live: languageCode[];
    locations: string[];
    store?: SavedStore;
  },
): Partial<StoreFields> {
  const {
    addLocations,
    locales,
    locations,
    newLocation,
    prices,
    removeLocations,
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
    ...(prices && { prices: chosenPrices(prices, sold, lists, store) }),
  };
}
