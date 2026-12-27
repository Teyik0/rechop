import { hasSession } from "./account";
import type { CartContent, Quote } from "./cart";
import { EMPTY_CART } from "./cart";
import type { Problem, Query } from "./client";
import type { Locale } from "./contract.gen";
import type { Messages } from "./messages";
import { messageOf } from "./messages";
import type { Observable } from "./observable";
import { observable } from "./observable";
import type { Rechop } from "./rechop";

type Distribute<Union> = Union extends unknown ? Omit<Union, "locale"> : never;

export type Delivery = Distribute<Query<"quote">>;

export interface Refusal {
  code: string | undefined;
  message: string;
  problem: Problem | undefined;
}

export interface QuoteState {
  cart: CartContent;
  failed: Refusal | undefined;
  pending: boolean;
  quote: Quote | undefined;
  removed: boolean;
}

export interface QuoteOptions {
  delivery?: Delivery;
  locale: Locale;
  messages?: Partial<Messages>;
}

export interface QuoteWatch extends Observable<QuoteState> {
  price: () => Promise<Quote | undefined>;
  setDelivery: (delivery: Delivery) => void;
  start: () => () => void;
}

export const refusalOf = (
  problem: Problem | { code: string; detail?: string } | undefined,
  locale: Locale,
  messages?: Partial<Messages>,
): Refusal => ({
  code: problem && "code" in problem ? problem.code : undefined,
  message: messageOf(problem, locale, messages),
  problem: problem && "status" in problem ? problem : undefined,
});

export const INITIAL_QUOTE: QuoteState = Object.freeze({
  cart: EMPTY_CART,
  quote: undefined,
  failed: undefined,
  pending: true,
  removed: false,
});

const buyerOf = ({ account }: Rechop) => {
  const { customer } = account.get();
  if (customer === undefined) {
    return hasSession(account) ? undefined : null;
  }
  return customer?.id ?? null;
};

export const watchQuote = (
  rechop: Rechop,
  options: QuoteOptions,
): QuoteWatch => {
  const state = observable<QuoteState>(INITIAL_QUOTE);
  let delivery: Delivery = options.delivery ?? {};
  let latest = 0;
  let dropped = false;

  const price = async () => {
    latest += 1;
    const call = latest;
    const cart = rechop.cart.get();
    if (!cart.items.length) {
      state.set({
        cart,
        quote: undefined,
        failed: undefined,
        pending: false,
        removed: dropped,
      });
      dropped = false;
      return;
    }
    state.set({ cart, pending: true });
    const query = { ...delivery, locale: options.locale };
    const priced = await rechop.cart.quote(query);
    const { error } = priced;
    const withoutCode =
      error?.code === "DISCOUNT_ATTEMPTS_EXCEEDED" && cart.discountCode
        ? await rechop.cart.quote(query, { withoutCode: true })
        : undefined;
    const { data } = withoutCode ?? priced;
    dropped ||= priced.removed || Boolean(withoutCode?.removed);
    if (call !== latest) {
      if (dropped && !state.get().pending) {
        state.set({ removed: true });
        dropped = false;
      }
      return data ?? undefined;
    }
    state.set({
      cart,
      quote: data ?? undefined,
      failed: error
        ? refusalOf(error, options.locale, options.messages)
        : undefined,
      pending: false,
      removed: dropped,
    });
    dropped = false;
    return data ?? undefined;
  };

  return {
    get: state.get,
    subscribe: state.subscribe,
    price,
    setDelivery: (next) => {
      if (JSON.stringify(next) !== JSON.stringify(delivery)) {
        delivery = next;
        price();
      }
    },
    start: () => {
      price();
      let buyer = buyerOf(rechop);
      const stopAccount = rechop.account.subscribe(() => {
        const next = buyerOf(rechop);
        const changed = next !== buyer;
        buyer = next;
        if (changed) {
          price();
        }
      });
      const stopCart = rechop.cart.subscribe(() => {
        if (rechop.cart.get() !== state.get().cart) {
          price();
        }
      });
      return () => {
        stopAccount();
        stopCart();
      };
    },
  };
};
