import type { languageCode } from "@rechop/server/modules/locales/model";
import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import { formatList } from "../../../../../lib/format";
import type { PriceList } from "../../../../../lib/prices";
import type { PhotoDraft } from "./gallery-draft";
import { galleryEdits } from "./gallery-draft";

export type SavedStore = StoreModel.storeListItem;

export type OpenStore = StoreModel.storeResult;

export interface StoreFields {
  assortment: StoreModel.assortment;
  currency: PriceListModel.currency;
  defaultLocale: languageCode;
  gallery: PhotoDraft[];
  handle: string;
  locales: languageCode[];
  locations: string[];
  name: string;
  newLocation?: string;
  prices: StoreModel.storePrices | null;
}

const KEPT = "keep";
const EMPTY = "empty";
const SHARE = "share:";
const COPY = "copy:";

export const priceKey = (prices: StoreFields["prices"]) => {
  if (!prices) {
    return KEPT;
  }
  if ("shareWith" in prices) {
    return `${SHARE}${prices.shareWith}`;
  }
  return prices.copyFrom ? `${COPY}${prices.copyFrom}` : EMPTY;
};

export const pricesOfKey = (key: string): StoreFields["prices"] => {
  if (key.startsWith(SHARE)) {
    return { shareWith: key.slice(SHARE.length) };
  }
  if (key.startsWith(COPY)) {
    return { copyFrom: key.slice(COPY.length) };
  }
  return key === EMPTY ? {} : null;
};

export const startingPrices = (
  lists: PriceList[],
  currency: PriceListModel.currency,
): StoreModel.storePrices => {
  const list = lists.find((other) => other.currency === currency);
  return list ? { shareWith: list.id } : {};
};

const listOf = (lists: PriceList[], storeId: string) =>
  lists.find(({ storeIds }) => storeIds.includes(storeId));

const isShared = (store: SavedStore) => store.sharesPricesWith.length > 0;

export function priceOptions({
  currency,
  lists,
  names,
  prices,
  store,
}: Pick<StoreFields, "currency" | "prices"> & {
  lists: PriceList[];
  names: Map<string, string>;
  store?: SavedStore;
}) {
  const others = lists
    .filter(
      (list) =>
        list.currency === currency &&
        !(store && list.storeIds.includes(store.id)),
    )
    .flatMap(({ id, name }) => [
      { value: `${SHARE}${id}`, label: `Same prices as ${name}` },
      { value: `${COPY}${id}`, label: `A copy of the prices of ${name}` },
    ]);
  const empty = { value: EMPTY, label: "No prices yet" };
  if (!store) {
    return [...others, empty];
  }
  const partners = store.sharesPricesWith.flatMap((id) => names.get(id) ?? []);
  return [
    {
      value: KEPT,
      label: isShared(store)
        ? `Shared with ${formatList(partners)}`
        : "Its own prices",
    },
    ...(isShared(store)
      ? [
          {
            value: `${COPY}${store.id}`,
            label: "Its own prices, starting from a copy of these",
          },
        ]
      : []),
    ...others,
    ...(priceKey(prices) === EMPTY ? [empty] : []),
  ];
}

export function priceHint(prices: StoreFields["prices"], store?: SavedStore) {
  const key = priceKey(prices);
  if (key.startsWith(SHARE) || (key === KEPT && store && isShared(store))) {
    return "A price set in one is set in all of them.";
  }
  if (key.startsWith(COPY)) {
    return "Changed on their own from then on.";
  }
  return key === EMPTY
    ? "It sells nothing until its products are priced."
    : "Set on each product, apart from the other stores.";
}

export function chosenPrices(
  prices: StoreModel.storePrices,
  currency: PriceListModel.currency,
  lists: PriceList[],
  store?: SavedStore,
): StoreFields["prices"] {
  const from = "shareWith" in prices ? prices.shareWith : prices.copyFrom;
  if (!from) {
    return {};
  }
  const list = listOf(lists, from);
  if (list?.currency !== currency) {
    throw new Error(
      `No store ${from} sells in ${currency}: take a store in this currency from list_stores.`,
    );
  }
  const own = store && list.storeIds.includes(store.id);
  if ("shareWith" in prices) {
    return own ? null : { shareWith: list.id };
  }
  if (own) {
    return isShared(store) ? { copyFrom: store.id } : null;
  }
  return { copyFrom: list.id };
}

export const storeEdits = (
  store: OpenStore,
  value: StoreFields,
  languages: languageCode[],
): StoreModel.patchBody => {
  const served = store.locales.map(({ code }) => code);
  const added = value.locales.filter((code) => !served.includes(code));
  const removed = served.filter((code) => !value.locales.includes(code));
  const gallery = galleryEdits(store.gallery, value.gallery, languages);
  const isDefault = store.locales.some(
    (locale) => locale.isDefault && locale.code === value.defaultLocale,
  );
  return {
    ...(value.name !== store.name && { name: value.name }),
    ...(added.length + removed.length > 0 && {
      locales: { add: added, remove: removed },
    }),
    ...(!isDefault && { defaultLocale: value.defaultLocale }),
    ...(value.prices && { prices: value.prices }),
    ...(value.assortment !== store.assortment && {
      assortment: value.assortment,
    }),
    ...(value.locations.join() !== store.locations.join() && {
      locations: value.locations,
    }),
    ...(gallery && { gallery }),
  };
};

export const losses = (
  store: SavedStore,
  { assortment, prices }: StoreModel.patchBody,
) => [
  ...(prices && !isShared(store)
    ? [
        `The prices ${store.name} has today are deleted. No other store uses them.`,
      ]
    : []),
  ...(prices && priceKey(prices) === EMPTY
    ? [`${store.name} sells nothing until its products are priced.`]
    : []),
  ...(assortment === "SELECTED"
    ? [`${store.name} sells nothing until you add products to it on Products.`]
    : []),
  ...(assortment === "ALL"
    ? [`${store.name} sells every product it prices, new ones included.`]
    : []),
];
