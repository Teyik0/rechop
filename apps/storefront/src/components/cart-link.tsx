import { useEffect, useState } from "react";

import { api } from "../lib/api";
import {
  CART_CHANGE,
  countOf,
  guestItems,
  saveGuestItems,
  withGuestCart,
} from "../lib/cart";

export function CartLink({ className }: { className: string }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = async () => {
      const locales = await api.locales.get();
      if (locales.error) {
        setCount(0);
        return;
      }
      const query = {
        locale: locales.data.find(({ isDefault }) => isDefault)?.code ?? "",
      };
      const { data, error } = await api.account.cart.get({ query });
      if (error) {
        setCount(error.status === 401 ? countOf(guestItems()) : 0);
        return;
      }
      const waiting = guestItems().length > 0;
      const lines = await withGuestCart(async () => {
        const guest = guestItems();
        if (!(guest.length || waiting)) {
          return data.lines;
        }
        if (!guest.length) {
          const { data: fresh } = await api.account.cart.get({ query });
          return fresh?.lines ?? data.lines;
        }
        const { data: merged, error: refused } =
          await api.account.cart.merge.post({ items: guest }, { query });
        if (refused) {
          return data.lines;
        }
        saveGuestItems([]);
        return merged.cart.lines;
      });
      setCount(countOf(lines));
    };
    sync();
    window.addEventListener(CART_CHANGE, sync);
    return () => window.removeEventListener(CART_CHANGE, sync);
  }, []);

  return (
    <a className={className} href="/panier">
      Panier
      {count ? <span className="tabular-nums"> ({count})</span> : null}
    </a>
  );
}
