import { getLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import {
  CART_CHANGE,
  countOf,
  guestItems,
  saveGuestCode,
  saveGuestItems,
  saveGuestOrder,
  withGuestCart,
} from "../lib/cart";
import { m } from "../paraglide/messages";

const signedOut = async () => {
  try {
    const response = await fetch("/api/auth/get-session");
    return response.ok && (await response.json()) === null;
  } catch {
    return false;
  }
};

export function CartLink({
  className,
  storeId,
}: {
  className: string;
  storeId: string;
}) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = async () => {
      if (await signedOut()) {
        setCount(countOf((await guestItems()) ?? []));
        return;
      }
      const query = { locale: getLocale() };
      const { cart } = api.stores({ storeId });
      const { data, error } = await cart.get({ query });
      if (error) {
        setCount(
          error.status === 401 ? countOf((await guestItems()) ?? []) : 0,
        );
        return;
      }
      const waiting = Boolean((await guestItems())?.length);
      const lines = await withGuestCart(async () => {
        const guest = await guestItems();
        if (!guest) {
          return data.lines;
        }
        if (!(guest.length || waiting)) {
          return data.lines;
        }
        if (!guest.length) {
          const { data: fresh } = await cart.get({ query });
          return fresh?.lines ?? data.lines;
        }
        const { data: merged, error: refused } = await cart.merge.post(
          { items: guest },
          { query },
        );
        if (refused) {
          return data.lines;
        }
        saveGuestCode(null);
        saveGuestOrder(null);
        saveGuestItems([]);
        return merged.cart.lines;
      });
      setCount(countOf(lines));
    };
    sync();
    window.addEventListener(CART_CHANGE, sync);
    return () => window.removeEventListener(CART_CHANGE, sync);
  }, [storeId]);

  return (
    <Link className={className} to="/cart">
      {m.common_nav_cart()}
      {count ? <span className="tabular-nums"> ({count})</span> : null}
    </Link>
  );
}
