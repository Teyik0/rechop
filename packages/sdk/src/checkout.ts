import type { Customer } from "./account";
import { hasChanged, tokenFor, tokenOf } from "./account";
import type { CartContent, Quote } from "./cart";
import { inBrowser, withoutCodeOf } from "./cart";
import type { Body, Data, Problem } from "./client";
import { unreachable } from "./client";
import type { Country, Locale } from "./contract.gen";
import type { LocalCode, Messages } from "./messages";
import type { Observable } from "./observable";
import { observable } from "./observable";
import type { Delivery, QuoteState, Refusal } from "./quote";
import { INITIAL_QUOTE, refusalOf, watchQuote } from "./quote";
import type { Rechop } from "./rechop";

type Sent = NonNullable<Body<"checkout">["delivery"]>;

export type Address = Extract<Sent, { method: "HOME" }>["address"];
export type Method = Sent["method"];
export type Placed = Data<"checkout">;

export interface Buyer {
  address?: Omit<Address, "country">;
  email: string;
  name: string;
}

export type AccountBuyer = Pick<Buyer, "address"> & { name?: string };

export interface CheckoutPages {
  cart: string;
  thanks: string;
  withdrawal: string;
}

export interface CheckoutOptions {
  country?: Country;
  locale: Locale;
  messages?: Partial<Messages>;
  pages: CheckoutPages;
  redirect?: (checkoutUrl: string) => void;
  store: Pick<Data<"profile">, "shipping">;
  termsId: string | null;
}

export interface CheckoutState extends QuoteState {
  accepted: boolean;
  at: Date | undefined;
  confirming: boolean;
  countries: Country[];
  country: Country | undefined;
  leaving: boolean;
  locationId: string | undefined;
  method: Method;
  ready: boolean;
  refusal: Refusal | undefined;
  termsId: string | null;
}

export interface Checkout extends Observable<CheckoutState> {
  accept: (accepted: boolean) => void;
  collect: (locationId?: string) => void;
  order: (buyer: Buyer | AccountBuyer) => Promise<Placed | undefined>;
  pickTime: (at: Date | undefined) => void;
  price: () => Promise<Quote | undefined>;
  ship: (country?: Country) => void;
  start: () => () => void;
}

interface Ordering {
  sent: Pick<Body<"checkout">, "guest" | "items" | "discountCode">;
  token: string | null;
}

interface Extra {
  accepted: boolean;
  leaving: boolean;
  refusal: Refusal | undefined;
  termsId: string | null;
}

interface Choice {
  at: Date | null | undefined;
  country: Country | undefined;
  locationId: string | undefined;
  method: Method;
}

const shipToOf = (
  choice: Choice,
  quote: Quote | undefined,
  countries: Country[],
) => choice.country ?? quote?.shipping?.country ?? countries[0];

const pickupOf = (choice: Choice, quote: Quote | undefined) =>
  quote?.pickup && quote.pickup.id === (choice.locationId ?? quote.pickup.id)
    ? quote.pickup
    : undefined;

const timeOf = (choice: Choice, quote: Quote | undefined) => {
  const times = pickupOf(choice, quote)?.times ?? [];
  if (choice.at === null) {
    return;
  }
  const chosen = choice.at?.getTime();
  return chosen === undefined
    ? times[0]
    : times.find((time) => time.getTime() === chosen);
};

const timeGone = (choice: Choice, quote: Quote | undefined) =>
  choice.method === "PICKUP" &&
  choice.at instanceof Date &&
  pickupOf(choice, quote) !== undefined &&
  timeOf(choice, quote) === undefined;

const deliveryOf = (choice: Choice): Delivery =>
  choice.method === "PICKUP" && choice.locationId
    ? { delivery: "PICKUP", locationId: choice.locationId }
    : { ...(choice.country && { country: choice.country }) };

const sentOf = (
  choice: Choice,
  quote: Quote,
  countries: Country[],
  typed: Buyer["address"],
):
  | { delivery: Sent }
  | {
      refusal: "NO_PICKUP_TIME" | "NO_DELIVERY" | "SHIPPING_ADDRESS_REQUIRED";
    } => {
  if (choice.method === "PICKUP") {
    const pickup = pickupOf(choice, quote);
    const at = timeOf(choice, quote);
    return pickup && at
      ? { delivery: { method: "PICKUP", locationId: pickup.id, at } }
      : { refusal: "NO_PICKUP_TIME" };
  }
  const shipTo = shipToOf(choice, quote, countries);
  if (!shipTo) {
    return { refusal: "NO_DELIVERY" };
  }
  return typed
    ? { delivery: { method: "HOME", address: { ...typed, country: shipTo } } }
    : { refusal: "SHIPPING_ADDRESS_REQUIRED" };
};

const firstOpen = (quote: Quote | undefined) =>
  quote?.pickupLocations.find(
    ({ available, times }) => available && times.length,
  )?.id;

const pageOf = (page: string) => new URL(page, window.location.href).href;

export const createCheckout = (
  rechop: Rechop,
  options: CheckoutOptions,
): Checkout => {
  const countries = options.store.shipping.map(({ country }) => country);
  let choice: Choice = {
    method: countries.length ? "HOME" : "PICKUP",
    country: options.country,
    locationId: undefined,
    at: undefined,
  };
  let doubtful: string | undefined;
  const quoted = watchQuote(rechop, {
    locale: options.locale,
    delivery: deliveryOf(choice),
    messages: options.messages,
  });
  const extra = observable<Extra>({
    termsId: options.termsId,
    accepted: false,
    refusal: undefined,
    leaving: false,
  });

  const sendable = (quote: Quote | undefined) =>
    choice.method === "PICKUP"
      ? Boolean(quote?.pickup && timeOf(choice, quote))
      : Boolean(shipToOf(choice, quote, countries));

  let last:
    | {
        quote: QuoteState;
        extra: Extra;
        choice: Choice;
        doubtful: string | undefined;
      }
    | undefined;
  let snapshot: CheckoutState = {
    ...INITIAL_QUOTE,
    ...extra.get(),
    ...choice,
    at: undefined,
    countries,
    confirming: false,
    ready: false,
  };
  const get = () => {
    const quote = quoted.get();
    const kept = extra.get();
    if (
      last?.quote === quote &&
      last.extra === kept &&
      last.choice === choice &&
      last.doubtful === doubtful
    ) {
      return snapshot;
    }
    last = { quote, extra: kept, choice, doubtful };
    snapshot = {
      ...quote,
      ...kept,
      ...choice,
      country: shipToOf(choice, quote.quote, countries),
      at: choice.method === "PICKUP" ? timeOf(choice, quote.quote) : undefined,
      countries,
      confirming:
        doubtful !== undefined && kept.refusal?.code === "ADDRESS_UNCONFIRMED",
      ready:
        Boolean(quote.quote) &&
        !quote.pending &&
        !quote.quote?.blockedBy &&
        !kept.leaving &&
        sendable(quote.quote),
    };
    return snapshot;
  };

  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  quoted.subscribe(() => {
    const { pending, quote } = quoted.get();
    if (!pending && timeGone(choice, quote)) {
      choice = { ...choice, at: null };
      extra.set({
        refusal: refusalOf(
          { code: "PICKUP_TIME_GONE" },
          options.locale,
          options.messages,
        ),
      });
    }
  });
  const choose = (next: Partial<Choice>) => {
    choice = { ...choice, ...next };
    notify();
    quoted.setDelivery(deliveryOf(choice));
  };

  let priced: Choice | undefined;
  let opened = false;
  const follow = (quote: Quote) => {
    if (choice.method === "PICKUP" ? quote.pickup : quote.shipping) {
      priced = choice;
    }
    if (opened) {
      return;
    }
    opened = true;
    if (choice.method === "HOME" && !quote.shipping && quote.pickup) {
      choose({ method: "PICKUP", locationId: quote.pickup.id });
    }
  };
  quoted.subscribe(() => {
    const { failed, pending, quote } = quoted.get();
    if (pending) {
      return;
    }
    if (quote) {
      follow(quote);
      return;
    }
    if (
      failed &&
      priced &&
      JSON.stringify(deliveryOf(priced)) !== JSON.stringify(deliveryOf(choice))
    ) {
      extra.set({ refusal: failed });
      choose(priced);
    }
  });
  quoted.subscribe(notify);
  extra.subscribe(notify);

  const chooseAs = (next: Partial<Choice>) => {
    extra.set({ refusal: undefined });
    choose(next);
  };

  const refuse = (
    code:
      | LocalCode
      | "CART_EMPTY"
      | "STORE_NOT_READY"
      | "STRIPE_UNAVAILABLE"
      | "SHIPPING_ADDRESS_REQUIRED"
      | "BUYER_REQUIRED",
  ) => {
    extra.set({
      refusal: refusalOf({ code }, options.locale, options.messages),
      leaving: false,
    });
  };

  const refused = async (problem: Problem, typed: string) => {
    const code = "code" in problem ? problem.code : undefined;
    if (code === "ADDRESS_UNCONFIRMED") {
      doubtful = typed;
    }
    extra.set({
      refusal: refusalOf(problem, options.locale, options.messages),
      leaving: false,
    });
    if (code === "ADDRESS_UNCONFIRMED") {
      return;
    }
    if (code === "TERMS_CHANGED" && "termsId" in problem) {
      extra.set({ termsId: problem.termsId, accepted: false });
      return;
    }
    if (code === "ORDER_NOT_REPLACEABLE") {
      rechop.cart.setReplaces(undefined);
      return;
    }
    if (code === "PICKUP_TIME_GONE") {
      choose({ at: null });
    }
    if (code === "PICKUP_NOT_OFFERED") {
      choose({ locationId: undefined, at: undefined });
    }
    await quoted.price();
  };

  const prepare = (
    typed: Buyer["address"],
  ):
    | { refusal: Parameters<typeof refuse>[0] }
    | { cart: CartContent; delivery: Sent; quote: Quote; termsId: string }
    | undefined => {
    if (!inBrowser()) {
      return { refusal: "NOT_IN_BROWSER" };
    }
    if (extra.get().leaving || quoted.get().pending) {
      return;
    }
    const { cart, failed, quote } = quoted.get();
    if (rechop.cart.get() !== cart) {
      quoted.price();
      return;
    }
    if (!cart.items.length) {
      return { refusal: "CART_EMPTY" };
    }
    const { accepted, termsId } = extra.get();
    if (!accepted) {
      return { refusal: "TERMS_NOT_ACCEPTED" };
    }
    if (!(quote && termsId)) {
      return { refusal: "STORE_NOT_READY" };
    }
    const sent = sentOf(choice, quote, countries, typed);
    const asked =
      failed?.code === "DISCOUNT_ATTEMPTS_EXCEEDED"
        ? withoutCodeOf(cart)
        : cart;
    return "refusal" in sent ? sent : { ...sent, cart: asked, quote, termsId };
  };

  const accountOrder = async (
    customer: Customer,
    { items, discountCode }: CartContent,
    typed: Partial<Buyer>,
  ): Promise<Ordering | Problem | "ACCOUNT_CHANGED"> => {
    const token = tokenFor(rechop.account, customer.id);
    const unnamed = token && !customer.name && typed.name;
    const { error } = unnamed
      ? await rechop.account.update({ name: unnamed }, token)
      : { error: null };
    if (error) {
      return error;
    }
    if (!token || tokenFor(rechop.account, customer.id) !== token) {
      await rechop.account.refresh();
      return "ACCOUNT_CHANGED";
    }
    return { sent: { items, ...(discountCode && { discountCode }) }, token };
  };

  const buyerOf = async (
    content: CartContent,
    typed: Partial<Buyer>,
  ): Promise<Ordering | Problem | "ACCOUNT_CHANGED" | "BUYER_REQUIRED"> => {
    if (hasChanged(rechop.account)) {
      await rechop.account.refresh();
      return "ACCOUNT_CHANGED";
    }
    const held = tokenOf(rechop.account);
    const known = rechop.account.get().customer;
    const customer =
      known === undefined ? await rechop.account.refresh() : known;
    const now = tokenOf(rechop.account);
    if (now && now !== held) {
      await rechop.account.refresh();
      return "ACCOUNT_CHANGED";
    }
    if (rechop.account.get().customer === undefined) {
      return unreachable(undefined);
    }
    if (customer) {
      return await accountOrder(customer, content, typed);
    }
    const { items, discountCode, replaces } = content;
    return typed.email && typed.name
      ? {
          sent: {
            guest: {
              items,
              ...(discountCode && { discountCode }),
              ...(replaces && { replaces }),
              email: typed.email,
              name: typed.name,
            },
          },
          token: null,
        }
      : "BUYER_REQUIRED";
  };

  const order = async (buyer: Buyer | AccountBuyer) => {
    const typed = buyer.address;
    const prepared = prepare(typed);
    if (!prepared) {
      return;
    }
    if ("refusal" in prepared) {
      refuse(prepared.refusal);
      return;
    }
    const { cart, delivery, quote, termsId } = prepared;
    const sentAddress =
      delivery.method === "HOME" ? JSON.stringify(delivery.address) : "";
    extra.set({ refusal: undefined, leaving: true });
    const ordering = await buyerOf(cart, buyer);
    if (typeof ordering === "string") {
      refuse(ordering);
      return;
    }
    if ("status" in ordering) {
      await refused(ordering, sentAddress);
      return;
    }
    const { data, error } = await rechop.checkout(
      {
        ...ordering.sent,
        delivery,
        ...(delivery.method === "HOME" &&
          doubtful === sentAddress && { addressConfirmed: true }),
        termsId,
        expected: {
          total: quote.totalAmount,
          currency: quote.currency,
          ...(delivery.method === "HOME" &&
            quote.shipping && { maxDays: quote.shipping.maxDays }),
        },
        returnUrl: pageOf(options.pages.thanks),
        cancelUrl: pageOf(options.pages.cart),
        withdrawalUrl: pageOf(options.pages.withdrawal),
      },
      { locale: options.locale },
      ordering.token,
    );
    if (error) {
      await refused(error, sentAddress);
      return;
    }
    rechop.cart.setReplaces(ordering.sent.guest ? data.order.id : undefined);
    rechop.cart.setPlaced(data.order.id);
    if (!data.checkoutUrl) {
      refuse("STRIPE_UNAVAILABLE");
      return data;
    }
    (options.redirect ?? ((url) => window.location.assign(url)))(
      data.checkoutUrl,
    );
    return data;
  };

  return {
    get,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ship: (country) =>
      chooseAs({ method: "HOME", ...(country && { country }) }),
    collect: (locationId) =>
      chooseAs({
        method: "PICKUP",
        locationId:
          locationId ?? choice.locationId ?? firstOpen(quoted.get().quote),
        at: undefined,
      }),
    pickTime: (at) => chooseAs({ at }),
    accept: (accepted) => extra.set({ accepted }),
    price: quoted.price,
    order,
    start: () => {
      const stop = quoted.start();
      if (!inBrowser()) {
        return stop;
      }
      const back = (event: PageTransitionEvent) => {
        if (event.persisted) {
          extra.set({ leaving: false });
        }
      };
      window.addEventListener("pageshow", back);
      return () => {
        stop();
        window.removeEventListener("pageshow", back);
      };
    },
  };
};
