import type { CartItem, Rechop } from "@rechop/sdk";
import { sameItem } from "@rechop/sdk";
import { useCart } from "@rechop/sdk/react";
import { getLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { api, rechopOf } from "../lib/api";
import { CART_CHANGE, countOf, withGuestCart } from "../lib/cart";
import { m } from "../paraglide/messages";

const signedOut = async () => {
  try {
    const response = await fetch("/api/auth/get-session");
    return response.ok && (await response.json()) === null;
  } catch {
    return false;
  }
};

const forgetMerged = (rechop: Rechop, merged: readonly CartItem[]) => {
  const left = rechop.cart.get().items.flatMap((line) => {
    const sent = merged.find((item) => sameItem(item, line));
    const quantity = line.quantity - (sent?.quantity ?? 0);
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  rechop.cart.clear();
  rechop.cart.setReplaces(undefined);
  for (const line of left) {
    rechop.cart.add(line);
  }
};

export function CartLink({
  className,
  storeId,
}: {
  className: string;
  storeId: string;
}) {
  const rechop = rechopOf(storeId);
  const guest = useCart(rechop);
  const [account, setAccount] = useState<number | undefined>(undefined);

  useEffect(() => {
    const sync = async () => {
      if (await signedOut()) {
        setAccount(undefined);
        return;
      }
      const query = { locale: getLocale() };
      const { cart } = api.stores({ storeId });
      const { data, error } = await cart.get({ query });
      if (error) {
        setAccount(error.status === 401 ? undefined : 0);
        return;
      }
      const waiting = rechop.cart.count() > 0;
      const lines = await withGuestCart(storeId, async () => {
        const { items } = rechop.cart.get();
        if (!(items.length || waiting)) {
          return data.lines;
        }
        if (!items.length) {
          const { data: fresh } = await cart.get({ query });
          return fresh?.lines ?? data.lines;
        }
        const { data: merged, error: refused } = await cart.merge.post(
          { items },
          { query },
        );
        if (refused) {
          return data.lines;
        }
        forgetMerged(rechop, items);
        return merged.cart.lines;
      });
      setAccount(countOf(lines));
      if (lines !== data.lines) {
        window.dispatchEvent(new Event(CART_CHANGE));
      }
    };
    let queued = false;
    const stop = rechop.cart.subscribe(() => {
      if (queued || !rechop.cart.count()) {
        return;
      }
      queued = true;
      setTimeout(() => {
        queued = false;
        sync();
      });
    });
    sync();
    window.addEventListener(CART_CHANGE, sync);
    return () => {
      stop();
      window.removeEventListener(CART_CHANGE, sync);
    };
  }, [rechop, storeId]);

  const count = account ?? countOf(guest.items);
  return (
    <Link className={className} to="/cart">
      {m.common_nav_cart()}
      {count ? <span className="tabular-nums"> ({count})</span> : null}
    </Link>
  );
}
