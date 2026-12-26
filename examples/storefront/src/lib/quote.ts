import { useCallback, useEffect, useRef, useState } from "react";

import { useCart, writeCart } from "./cart";
import type { Country, Problem, Quote, QuoteBody } from "./rechop";
import { reach, rechop, STORE_ID } from "./rechop";
import { useShop } from "./shop";

export type Delivery =
  | { country?: Country; delivery?: "HOME" }
  | { delivery: "PICKUP"; locationId: string };

const dropUnsold = (asked: QuoteBody, quote: Quote) => {
  const sold = new Set(quote.lines.map(({ variantId }) => variantId));
  const unsold = new Set(
    asked.items
      .map(({ variantId }) => variantId)
      .filter((variantId) => !sold.has(variantId)),
  );
  if (unsold.size) {
    writeCart((saved) => ({
      ...saved,
      items: saved.items.filter(({ variantId }) => !unsold.has(variantId)),
    }));
  }
  return unsold.size > 0;
};

export const useQuote = (delivery: Delivery = {}) => {
  const cart = useCart();
  const { locale } = useShop();
  const [quote, setQuote] = useState<Quote>();
  const [problem, setProblem] = useState<Problem>();
  const [pending, setPending] = useState(true);
  const [removed, setRemoved] = useState(false);
  const latest = useRef(0);
  const asked = JSON.stringify(delivery);

  const price = useCallback(async () => {
    latest.current += 1;
    const call = latest.current;
    if (!cart.items.length) {
      setQuote(undefined);
      setProblem(undefined);
      setPending(false);
      return;
    }
    setPending(true);
    const { data, error } = await reach(() =>
      rechop.POST("/stores/{storeId}/cart/quote", {
        params: {
          path: { storeId: STORE_ID },
          query: { locale, ...(JSON.parse(asked) as Delivery) },
        },
        body: cart,
      }),
    );
    if (call !== latest.current) {
      return;
    }
    setPending(false);
    setProblem(error);
    setQuote(data);
    if (data && dropUnsold(cart, data)) {
      setRemoved(true);
    }
    return data;
  }, [asked, cart, locale]);

  useEffect(() => {
    price();
  }, [price]);

  return { cart, pending, price, problem, quote, removed };
};
