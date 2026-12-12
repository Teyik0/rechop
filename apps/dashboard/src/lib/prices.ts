import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import { amount } from "@rechop/server/modules/price-lists/model";
import { createContext, use } from "react";
import { Value } from "typebox/value";

import { formatPrice } from "./format";

export type PriceList = PriceListModel.priceListResult;
export type Prices = PriceListModel.priceMap;

export const PriceListsContext = createContext<PriceList[]>([]);

export const usePriceLists = () => use(PriceListsContext);

export const listLabel = ({ name, currency }: PriceList) =>
  `${name} (${currency})`;

export const priceEntries = (prices: Prices) =>
  Object.entries(prices).map(([priceListId, value]) => ({
    priceListId,
    amount: value,
  }));

const priceEdits = (before: Prices, after: Prices) => ({
  create: priceEntries(after).filter(
    ({ priceListId }) => before[priceListId] === undefined,
  ),
  update: priceEntries(after).filter(
    ({ priceListId, amount: value }) =>
      before[priceListId] !== undefined && before[priceListId] !== value,
  ),
  delete: Object.keys(before).filter(
    (priceListId) => after[priceListId] === undefined,
  ),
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

export const withPrice = (
  prices: Prices,
  priceListId: string,
  cents: number,
) => {
  const { [priceListId]: _, ...rest } = prices;
  return Number.isNaN(cents) ? rest : { ...rest, [priceListId]: cents };
};

export const formatPrices = (prices: Prices, lists: PriceList[]) =>
  lists.flatMap(({ id, currency }) => {
    const value = prices[id];
    return value === undefined ? [] : [formatPrice(value, currency)];
  });
