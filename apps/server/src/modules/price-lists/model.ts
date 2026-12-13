import type { UnwrapSchema } from "elysia";

import { repeated, t, uuid } from "../shared";
import type { ASSORTMENTS } from "../stores/constants";
import {
  CURRENCIES,
  MAX_PRICE,
  MAX_PRICE_LIST_NAME,
  MAX_PRICE_LISTS,
} from "./constants";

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
  description: "In the smallest unit of the list's currency, such as cents.",
});

const priceEntry = t.ObjectClosed({ priceListId: uuid, amount });
export type priceEntry = UnwrapSchema<typeof priceEntry>;

export const prices = t.Refine(
  t.Array(priceEntry, {
    maxItems: MAX_PRICE_LISTS,
    description:
      "The variant's price in each price list that sells it, each list once; empty when no list sells it yet, and then no store does. Take priceListId from list_price_lists.",
  }),
  (sent) => !repeated(sent.map(({ priceListId }) => priceListId)),
  (sent) =>
    `Price list ${repeated(sent.map(({ priceListId }) => priceListId))} is sent twice: send it once.`,
);

export interface PriceEdits {
  create?: priceEntry[];
  delete?: string[];
  update?: priceEntry[];
}

export const editedLists = ({
  create = [],
  update = [],
  delete: removed = [],
}: PriceEdits) => [
  ...create.map(({ priceListId }) => priceListId),
  ...update.map(({ priceListId }) => priceListId),
  ...removed,
];

export const priceEdits = t.Operations(
  {
    create: t.OptionalArray(priceEntry, MAX_PRICE_LISTS),
    update: t.OptionalArray(priceEntry, MAX_PRICE_LISTS),
    delete: t.OptionalArray(uuid, MAX_PRICE_LISTS),
  },
  (sent) => {
    const twice = repeated(editedLists(sent as PriceEdits));
    return twice
      ? `Price list ${twice} is sent more than once across create, update and delete: send it once.`
      : "";
  },
  "Each price list at most once across create, update and delete: create a price in a list that has none for this variant, update or delete one it has.",
);

export const priceMap = t.Record(t.String({ format: "uuid" }), t.Integer(), {
  description:
    "Amount by price list id, in the list's currency. A list missing here does not sell the variant.",
});
export type priceMap = Record<string, number>;

export const applyPriceEdits = (
  current: priceMap,
  { create = [], update = [], delete: removed = [] }: PriceEdits = {},
): priceMap => {
  const next = { ...current };
  for (const { priceListId, amount: value } of [...create, ...update]) {
    next[priceListId] = value;
  }
  for (const priceListId of removed) {
    delete next[priceListId];
  }
  return next;
};

export const pricesChange = (current: priceMap, edits: PriceEdits = {}) =>
  (edits.create?.length ?? 0) > 0 ||
  (edits.delete?.length ?? 0) > 0 ||
  (edits.update ?? []).some(
    ({ priceListId, amount: value }) => current[priceListId] !== value,
  );

export const priceMapOf = (entries: priceEntry[]): priceMap =>
  Object.fromEntries(
    entries.map(({ priceListId, amount: value }) => [priceListId, value]),
  );

const name = t.String({ minLength: 1, maxLength: MAX_PRICE_LIST_NAME });

export const priceListParams = t.Object({ priceListId: uuid });
export type priceListParams = UnwrapSchema<typeof priceListParams>;

export const postBody = t.ObjectClosed({
  name,
  currency: t.UnionEnum(CURRENCIES, {
    description:
      "Fixed once created: a store sells in its list's currency, and amounts are in this currency.",
  }),
});
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.ObjectClosed({ name: t.Optional(name) });
export type patchBody = UnwrapSchema<typeof patchBody>;

export const priceListResult = t.ObjectClosed({
  id: uuid,
  name,
  currency,
  stores: t.ArrayUnbounded(uuid, {
    description: "The stores that sell at this list's prices.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type priceListResult = UnwrapSchema<typeof priceListResult>;

export const priceListList = t.ArrayUnbounded(priceListResult);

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
