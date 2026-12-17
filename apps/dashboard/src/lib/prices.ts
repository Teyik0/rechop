import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import { amount } from "@rechop/server/modules/price-lists/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { createContext, use } from "react";
import { Value } from "typebox/value";

import { formatPrice } from "./format";

export interface PriceList {
  currency: PriceListModel.currency;
  id: string;
  name: string;
  storeIds: string[];
}
export type Prices = PriceListModel.priceMap;

export const PriceListsContext = createContext<PriceList[]>([]);

export const usePriceLists = () => use(PriceListsContext);

export const listLabel = ({ name, currency }: PriceList) =>
  `${name} (${currency})`;

export const priceGroups = (
  stores: StoreModel.storeListItem[],
): PriceList[] => {
  const grouped = new Set<string>();
  return stores.flatMap((store) => {
    if (grouped.has(store.id)) {
      return [];
    }
    const members = stores.filter(
      ({ id }) => id === store.id || store.sharesPricesWith.includes(id),
    );
    for (const { id } of members) {
      grouped.add(id);
    }
    return [
      {
        id: store.id,
        currency: store.currency,
        name: members.map(({ name }) => name).join(" · "),
        storeIds: members.map(({ id }) => id),
      },
    ];
  });
};

export const priceEntries = (prices: Prices) =>
  Object.entries(prices).map(([storeId, value]) => ({
    storeId,
    amount: value,
  }));

const priceEdits = (before: Prices, after: Prices) => ({
  create: priceEntries(after).filter(
    ({ storeId }) => before[storeId] === undefined,
  ),
  update: priceEntries(after).filter(
    ({ storeId, amount: value }) =>
      before[storeId] !== undefined && before[storeId] !== value,
  ),
  delete: Object.keys(before).filter((storeId) => after[storeId] === undefined),
});

export const changedPrices = (before: Prices, after: Prices) => {
  const edits = priceEdits(before, after);
  return edits.create.length || edits.update.length || edits.delete.length
    ? edits
    : undefined;
};

export const validAmount = (value: number) => Value.Check(amount, value);

export const pricesValid = (prices: Prices) => {
  const values = Object.values(prices);
  return values.length > 0 && values.every(validAmount);
};

export const amountsIn = (prices: Prices, { storeIds }: PriceList) =>
  new Set(storeIds.flatMap((id) => prices[id] ?? []));

export const priceIn = (prices: Prices, list: PriceList) =>
  [...amountsIn(prices, list)][0];

export const withPrice = (
  prices: Prices,
  { storeIds }: PriceList,
  cents: number,
): Prices => {
  const rest = Object.fromEntries(
    Object.entries(prices).filter(([id]) => !storeIds.includes(id)),
  );
  return Number.isNaN(cents)
    ? rest
    : { ...rest, ...Object.fromEntries(storeIds.map((id) => [id, cents])) };
};

export const formatPrices = (prices: Prices, lists: PriceList[]) =>
  lists.flatMap((list) => {
    const value = priceIn(prices, list);
    return value === undefined ? [] : [formatPrice(value, list.currency)];
  });
