import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { hasValue } from "@rechop/server/modules/discounts/model";
import {
  CURRENCIES,
  MAX_PRICE,
} from "@rechop/server/modules/price-lists/constants";
import type { currency } from "@rechop/server/modules/price-lists/model";

import { formatPrice } from "../../../../../lib/format";
import type { Store } from "../../../../../lib/stores";
import { m } from "../../../../../paraglide/messages";

export interface DraftAmount {
  currency: currency;
  minSubtotal: number | null;
  value?: number | null;
}

interface Reach {
  amounts: DraftAmount[];
  storeIds: string[] | null;
}

const soldIn = (stores: Store[], storeIds: Reach["storeIds"]) =>
  new Set(
    stores
      .filter(({ id }) => storeIds?.includes(id) ?? true)
      .map((store) => store.currency),
  );

export const shownCurrencies = (
  { amounts, storeIds }: Reach,
  stores: Store[],
) => {
  const sold = soldIn(stores, storeIds);
  return CURRENCIES.filter(
    (code) =>
      sold.has(code) || amounts.some((amount) => amount.currency === code),
  );
};

export const limitsCurrencies = (amounts: DraftAmount[]) =>
  amounts.some(({ value, minSubtotal }) => value || minSubtotal);

export const missingCurrencies = (
  { amounts, storeIds }: Reach,
  stores: Store[],
) =>
  limitsCurrencies(amounts)
    ? [...soldIn(stores, storeIds)].filter(
        (code) => !amounts.some((amount) => amount.currency === code),
      )
    : [];

export const withAmount = (
  amounts: DraftAmount[],
  code: currency,
  edit: Partial<DraftAmount>,
): DraftAmount[] => {
  const next = {
    value: null,
    minSubtotal: null,
    ...amounts.find((amount) => amount.currency === code),
    ...edit,
    currency: code,
  };
  const others = amounts.filter((amount) => amount.currency !== code);
  return next.value === null && next.minSubtotal === null
    ? others
    : [...others, next].toSorted(
        (a, b) =>
          CURRENCIES.indexOf(a.currency) - CURRENCIES.indexOf(b.currency),
      );
};

export const withoutValues = (amounts: DraftAmount[]) =>
  amounts.map(({ currency: code, minSubtotal }) => ({
    currency: code,
    minSubtotal: minSubtotal ?? 0,
  }));

export const sentAmounts = (
  kind: DiscountModel.discountKind,
  amounts: DraftAmount[],
) => {
  if (hasValue(kind)) {
    return amounts.flatMap(({ currency: code, value, minSubtotal }) =>
      value ? [{ currency: code, value, minSubtotal: minSubtotal ?? 0 }] : [],
    );
  }
  const minimums = withoutValues(amounts);
  return limitsCurrencies(minimums) ? minimums : [];
};

export const amountBreak = (
  kind: DiscountModel.discountKind,
  { currency: code, value, minSubtotal }: DraftAmount,
) => {
  if (hasValue(kind) && !(value && value >= 1 && value <= MAX_PRICE)) {
    return m.discounts_amount_least({ amount: formatPrice(1, code) });
  }
  return minSubtotal !== null && !(minSubtotal >= 0 && minSubtotal <= MAX_PRICE)
    ? m.discounts_minimum_range({ amount: formatPrice(MAX_PRICE, code) })
    : undefined;
};

export const amountsError = (
  kind: DiscountModel.discountKind,
  amounts: DraftAmount[],
) =>
  hasValue(kind) && !amounts.length
    ? m.discounts_amount_missing()
    : amounts.map((amount) => amountBreak(kind, amount)).find(Boolean);

export const minimumText = (amounts: DraftAmount[]) =>
  amounts
    .flatMap(({ currency: code, minSubtotal }) =>
      minSubtotal ? [formatPrice(minSubtotal, code)] : [],
    )
    .join(" / ");
