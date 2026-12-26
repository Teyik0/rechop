import { formatPrice } from "../lib/format";
import type { Currency } from "../lib/rechop";
import { useShop } from "../lib/shop";

export function Price({
  amount,
  currency,
}: {
  amount: number;
  currency?: Currency;
}) {
  const { locale, store } = useShop();
  return (
    <span className="tabular-nums">
      {formatPrice(amount, currency ?? store.currency, locale)}
    </span>
  );
}

export const usePrice = () => {
  const { locale, store } = useShop();
  return (amount: number) => formatPrice(amount, store.currency, locale);
};
