import type { UnwrapSchema } from "elysia";

import { repeated, t, uuid } from "../shared";
import type { ASSORTMENTS } from "../stores/constants";
import { CURRENCIES, MAX_PRICE, MAX_PRICED_STORES } from "./constants";

export const currency = t.UnionEnum(CURRENCIES);
export type currency = UnwrapSchema<typeof currency>;

export interface ListPricing {
  currency: currency;
  priceListId: string;
}

export interface StorePricing extends ListPricing {
  assortment: (typeof ASSORTMENTS)[number];
  id: string;
  stockPoolId: string;
}

export const amount = t.Integer({
  minimum: 0,
  maximum: MAX_PRICE,
  description: "In the smallest unit of the store's currency, such as cents.",
});

const priceEntry = t.ObjectClosed({ storeId: uuid, amount });
export type priceEntry = UnwrapSchema<typeof priceEntry>;

const storeAmounts = (description: string) =>
  t.Refine(
    t.Array(priceEntry, {
      maxItems: MAX_PRICED_STORES,
      description: `${description} Each store once, in the store's currency. Stores that share their prices (sharesPricesWith in list_stores) take one amount: setting it in one sets it in all of them.`,
    }),
    (sent) => !repeated(sent.map(({ storeId }) => storeId)),
    (sent) =>
      `Store ${repeated(sent.map(({ storeId }) => storeId))} is sent twice: send it once.`,
  );

export const prices = storeAmounts(
  "The variant's price in each store that sells it; empty when no store sells it alone.",
);

export const surcharges = storeAmounts(
  "Added to the pack price for each item of the slot the customer takes from this option. Only in a slot that lets the customer choose, and then in every store that sells the pack: 0 where it is included. Omit it when the option costs nothing more.",
);

export interface PriceEdits {
  create?: priceEntry[];
  delete?: string[];
  update?: priceEntry[];
}

export const editedStores = ({
  create = [],
  update = [],
  delete: removed = [],
}: PriceEdits) => [
  ...create.map(({ storeId }) => storeId),
  ...update.map(({ storeId }) => storeId),
  ...removed,
];

export const priceEdits = t.Operations(
  {
    create: t.OptionalArray(priceEntry, MAX_PRICED_STORES),
    update: t.OptionalArray(priceEntry, MAX_PRICED_STORES),
    delete: t.OptionalArray(uuid, MAX_PRICED_STORES),
  },
  (sent) => {
    const twice = repeated(editedStores(sent as PriceEdits));
    return twice
      ? `Store ${twice} is sent more than once across create, update and delete: send it once.`
      : "";
  },
  "Each store at most once across create, update and delete: create a price in a store that has none for this variant, update or delete one it has. Stores that share their prices change together.",
);

export const priceMap = t.Record(t.String({ format: "uuid" }), t.Integer(), {
  description:
    "Amount by store id, in the store's currency. A store missing here does not sell it alone.",
});
export type priceMap = Record<string, number>;

export const applyPriceEdits = (
  current: priceMap,
  { create = [], update = [], delete: removed = [] }: PriceEdits = {},
): priceMap => {
  const next = { ...current };
  for (const { storeId, amount: value } of [...create, ...update]) {
    next[storeId] = value;
  }
  for (const storeId of removed) {
    delete next[storeId];
  }
  return next;
};

export const pricesChange = (current: priceMap, edits: PriceEdits = {}) =>
  (edits.create?.length ?? 0) > 0 ||
  (edits.delete?.length ?? 0) > 0 ||
  (edits.update ?? []).some(
    ({ storeId, amount: value }) => current[storeId] !== value,
  );

export interface LoadedPrice {
  amount: number;
  priceListId: string;
  stores: { id: string }[];
}

export const priceMapOf = (entries: LoadedPrice[]): priceMap =>
  Object.fromEntries(
    entries
      .flatMap(({ amount: value, stores }) =>
        stores.map(({ id }) => [id, value] as const),
      )
      .toSorted(([a], [b]) => a.localeCompare(b)),
  );

export const createdPriceMap = (entries: priceEntry[]): priceMap =>
  Object.fromEntries(
    entries.map(({ storeId, amount: value }) => [storeId, value]),
  );

const perCurrency = {
  description:
    "One entry per currency, largest first, in its smallest unit and never converted: amounts in different currencies do not add up. A currency without any order is left out.",
};

export const amounts = t.ArrayUnbounded(
  t.ObjectClosed({ currency, amount: t.Integer() }),
  perCurrency,
);
export type amounts = UnwrapSchema<typeof amounts>;

export const sales = t.ArrayUnbounded(
  t.ObjectClosed({ currency, amount: t.Integer(), orders: t.Integer() }),
  perCurrency,
);
export type sales = UnwrapSchema<typeof sales>;
