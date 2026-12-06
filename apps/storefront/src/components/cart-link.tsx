import { useEffect, useState } from "react";

import { api } from "../lib/api";
import {
  CART_CHANGE,
  countOf,
  guestItems,
  sameItems,
  saveGuestItems,
} from "../lib/cart";

export function CartLink({ className }: { className: string }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = async () => {
      const { data, error } = await api.account.cart.get();
      if (error) {
        setCount(error.status === 401 ? countOf(guestItems()) : 0);
        return;
      }
      const guest = guestItems();
      if (!guest.length) {
        setCount(countOf(data.lines));
        return;
      }
      const { data: merged, error: refused } =
        await api.account.cart.merge.post({ items: guest });
      if (refused) {
        setCount(countOf(data.lines));
        return;
      }
      setCount(countOf(merged.cart.lines));
      if (!sameItems(guestItems(), guest)) {
        await sync();
        return;
      }
      saveGuestItems([]);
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
