import type { languageCode } from "@rechop/server/modules/locales/model";
import { localeCode, MAX_LOCALES } from "@rechop/server/modules/locales/model";
import { currency } from "@rechop/server/modules/price-lists/model";
import { t, uuid } from "@rechop/server/modules/shared";
import * as StoreModel from "@rechop/server/modules/stores/model";
import type { UnwrapSchema } from "elysia";

import { handleOf } from "../../../../../lib/handle";
import type { PriceList } from "../../../../../lib/prices";
import type { SavedStore, StoreFields } from "./store-draft";
import { chosenPrices, startingPrices } from "./store-draft";

const savedForm = t.ObjectClosed({
  name: StoreModel.storeName,
  locales: t.Array(localeCode, {
    minItems: 1,
    maxItems: MAX_LOCALES,
    uniqueItems: true,
  }),
  defaultLocale: localeCode,
  prices: StoreModel.storePrices,
  assortment: StoreModel.assortment,
  stockPoolId: uuid,
});

const newForm = t.ObjectClosed({
  ...savedForm.properties,
  handle: StoreModel.handle,
  currency,
});
export type StoreForm = UnwrapSchema<typeof newForm>;

export const storeFormTool = {
  name: "fill_store_form",
  starter: {
    label: "Fill this store form",
    prompt: "Fill the store form: ",
  },
  description:
    "Fill the store form open in the dashboard. It does not save: the user reviews and saves it, so never call create_store or update_store for what this form holds. handle and currency exist only on a new store; the handle follows the name unless given, and can never be changed once saved. locales is the whole list of languages the store serves, each one live (list_languages), and defaultLocale one of them. prices: { shareWith: storeId } sells at the prices of another store in the same currency, a price set in one being then set in both; { copyFrom: storeId } starts from a copy of them, or, with the store's own id, stops sharing and keeps its prices; {} starts without prices, for a new store. Without prices, a new store shares those of the first store in its currency, if any. Store ids come from list_stores. assortment: ALL sells every product it prices, SELECTED only the ones added to it later on Products. stockPoolId, from list_stock_pools, only when the user names where its stock is. Shipping rates are not in this form: they are set on Settings > Shipping once the store exists. The result shows what the form now holds.",
};

export const storeFormSchema = (saved: boolean) =>
  saved ? savedForm : newForm;

export function filledStore(
  fields: Partial<StoreForm>,
  current: StoreFields,
  {
    lists,
    live,
    pools,
    store,
  }: {
    lists: PriceList[];
    live: languageCode[];
    pools: string[];
    store?: SavedStore;
  },
): Partial<StoreFields> {
  const { locales, prices, ...rest } = fields;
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
  if (fields.stockPoolId && !pools.includes(fields.stockPoolId)) {
    throw new Error(
      `No stock pool ${fields.stockPoolId}: take one from list_stock_pools.`,
    );
  }
  const followsName =
    !store && fields.name && current.handle === handleOf(current.name);
  return {
    ...(followsName && { handle: handleOf(fields.name ?? "") }),
    ...(sold !== current.currency && { prices: startingPrices(lists, sold) }),
    ...(first && {
      locales: served,
      ...(!served.includes(current.defaultLocale) && { defaultLocale: first }),
    }),
    ...rest,
    ...(prices && { prices: chosenPrices(prices, sold, lists, store) }),
  };
}
