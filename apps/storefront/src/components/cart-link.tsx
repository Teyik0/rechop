import { useCart } from "@rechop/sdk/react";
import { getLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { api, rechopOf } from "../lib/api";
import { CART_CHANGE, countOf } from "../lib/cart";
import { m } from "../paraglide/messages";

const signedOut = async () => {
  try {
    const response = await fetch("/api/auth/get-session");
    return response.ok && (await response.json()) === null;
  } catch {
    return false;
  }
};

const oneAtATime = <T,>(name: string, run: () => Promise<T>): Promise<T> =>
  "locks" in navigator ? navigator.locks.request(name, run) : run();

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
      const lines = await oneAtATime(`rechop:${storeId}:merge`, async () => {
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
        rechop.cart.clear();
        rechop.cart.setReplaces(undefined);
        return merged.cart.lines;
      });
      setAccount(countOf(lines));
    };
    sync();
    window.addEventListener(CART_CHANGE, sync);
    return () => window.removeEventListener(CART_CHANGE, sync);
  }, [rechop, storeId]);

  const count = account ?? countOf(guest.items);
  return (
    <Link className={className} to="/cart">
      {m.common_nav_cart()}
      {count ? <span className="tabular-nums"> ({count})</span> : null}
    </Link>
  );
}
