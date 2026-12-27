import { useEffect, useState, useSyncExternalStore } from "react";

import type { Account, AccountState } from "./account";
import { UNKNOWN_ACCOUNT } from "./account";
import type { CartContent } from "./cart";
import { EMPTY_CART } from "./cart";
import type { Checkout, CheckoutOptions, CheckoutState } from "./checkout";
import { createCheckout } from "./checkout";
import type { Observable } from "./observable";
import type { QuoteOptions, QuoteState, QuoteWatch } from "./quote";
import { watchQuote } from "./quote";
import type { Rechop } from "./rechop";

const useWatched = <State>(watched: Observable<State>): State =>
  useSyncExternalStore(watched.subscribe, watched.get, watched.get);

export const useCart = ({ cart }: Rechop): CartContent =>
  useSyncExternalStore(cart.subscribe, cart.get, () => EMPTY_CART);

export const useQuote = (
  rechop: Rechop,
  options: QuoteOptions,
): QuoteState & Pick<QuoteWatch, "price"> => {
  const [watched] = useState(() => watchQuote(rechop, options));
  useEffect(() => watched.start(), [watched]);
  const delivery = JSON.stringify(options.delivery ?? {});
  useEffect(() => {
    watched.setDelivery(JSON.parse(delivery));
  }, [delivery, watched]);
  return { ...useWatched(watched), price: watched.price };
};

export const useCheckout = (
  rechop: Rechop,
  options: CheckoutOptions,
): CheckoutState & Omit<Checkout, "get" | "subscribe" | "start"> => {
  const [checkout] = useState(() => createCheckout(rechop, options));
  useEffect(() => checkout.start(), [checkout]);
  const { accept, collect, order, pickTime, price, ship } = checkout;
  return {
    ...useWatched(checkout),
    accept,
    collect,
    order,
    pickTime,
    price,
    ship,
  };
};

export const useAccount = ({
  account,
}: Rechop): AccountState & Omit<Account, "get" | "subscribe" | "start"> => {
  useEffect(() => account.start(), [account]);
  const { get, start: _start, subscribe, ...actions } = account;
  return {
    ...useSyncExternalStore(subscribe, get, () => UNKNOWN_ACCOUNT),
    ...actions,
  };
};
