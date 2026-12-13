import type { UnwrapSchema } from "elysia";

import { localeCode, MAX_LOCALES } from "../locales/model";
import { currency } from "../price-lists/model";
import { t, uuid } from "../shared";
import {
  ASSORTMENTS,
  MAX_ASSORTMENT_EDITS,
  MAX_HOST_LENGTH,
  MAX_STORE_NAME,
  STORE_HANDLE,
  STORE_HOST,
} from "./constants";

export const handle = t.String({
  pattern: STORE_HANDLE.source,
  maxLength: 63,
  description: "One DNS label: lowercase letters, digits and inner hyphens.",
});

export const host = t.String({
  pattern: STORE_HOST.source,
  maxLength: MAX_HOST_LENGTH,
  description:
    "A domain as browsers send it in Host: lowercase, with its port if any.",
});

export const storeName = t.String({ minLength: 1, maxLength: MAX_STORE_NAME });

export const assortment = t.UnionEnum(ASSORTMENTS, {
  description:
    "ALL: the store sells every product its price list prices, except the ones removed from it. SELECTED: it sells only the products added to it, and a new product stays out until added.",
});
export type assortment = UnwrapSchema<typeof assortment>;

export const storeParams = t.Object({ storeId: uuid });
export type storeParams = UnwrapSchema<typeof storeParams>;

export const hostParams = t.Object({ host });
export type hostParams = UnwrapSchema<typeof hostParams>;

export const servedLocale = t.ObjectClosed({
  code: localeCode,
  isDefault: t.Boolean(),
});
export type servedLocale = UnwrapSchema<typeof servedLocale>;

export const locales = t.Array(servedLocale, {
  minItems: 1,
  maxItems: MAX_LOCALES,
});

export const hostResult = t.ObjectClosed({
  id: uuid,
  name: storeName,
  currency,
  locales,
});
export type hostResult = UnwrapSchema<typeof hostResult>;

export const storeResult = t.ObjectClosed({
  id: uuid,
  handle,
  name: storeName,
  priceListId: uuid,
  currency,
  assortment,
  exceptions: t.Integer({
    description:
      "How many products the assortment lists: the ones removed from the store when it is ALL, the only ones the store sells when it is SELECTED.",
  }),
  stockPoolId: t.String({
    format: "uuid",
    description:
      "The stock pool the store sells from: what it can sell of a stock is what the pool's locations hold, and orders ship from them in the pool's order.",
  }),
  locales,
  domains: t.ArrayUnbounded(host),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type storeResult = UnwrapSchema<typeof storeResult>;

export const storeListItem = t.Omit(storeResult, ["exceptions"]);
export type storeListItem = UnwrapSchema<typeof storeListItem>;

export const storeList = t.ArrayUnbounded(storeListItem);

const servedLocales = t.Array(localeCode, {
  minItems: 1,
  maxItems: MAX_LOCALES,
  uniqueItems: true,
});

export const postBody = t.Refine(
  t.ObjectClosed({
    name: storeName,
    handle,
    locales: servedLocales,
    defaultLocale: localeCode,
    priceListId: uuid,
    assortment: t.Optional(assortment),
    stockPoolId: t.Optional(uuid),
  }),
  ({ locales: served, defaultLocale }) => served.includes(defaultLocale),
  () => "defaultLocale must be one of locales.",
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.ObjectClosed({
  name: t.Optional(storeName),
  priceListId: t.Optional(uuid),
  currency: t.Optional(currency),
  defaultLocale: t.Optional(localeCode),
  locales: t.Optional(t.References("Language", MAX_LOCALES, localeCode)),
  assortment: t.Optional(assortment),
  stockPoolId: t.Optional(uuid),
  products: t.Optional(t.References("Product", MAX_ASSORTMENT_EDITS)),
});
export type patchBody = UnwrapSchema<typeof patchBody>;
