import type { languageCode } from "@spice-world/server/modules/locales/model";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import {
  CART_CHANGE,
  countOf,
  guestItems,
  saveGuestItems,
  withGuestCart,
} from "../lib/cart";
import { storeLocale } from "../lib/locale";

const signedOut = async () => {
  try {
    const response = await fetch("/api/auth/get-session");
    return response.ok && (await response.json()) === null;
  } catch {
    return false;
  }
};

export function CartLink({ className }: { className: string }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = async () => {
      if (await signedOut()) {
        setCount(countOf((await guestItems()) ?? []));
        return;
      }
      let query: { locale: languageCode };
      try {
        query = { locale: await storeLocale() };
      } catch {
        setCount(0);
        return;
      }
      const { data, error } = await api.account.cart.get({ query });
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
