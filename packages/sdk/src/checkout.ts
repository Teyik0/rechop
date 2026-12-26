import type { Quote } from "./cart";
import { inBrowser } from "./cart";
import type { Body, Data, Problem } from "./client";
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

export interface CheckoutPages {
  cart: string;
  thanks: string;
  withdrawal: string;
}

export interface CheckoutOptions {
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
  order: (buyer: Buyer) => Promise<Placed | undefined>;
  pickTime: (at: Date | undefined) => void;
  price: () => Promise<Quote | undefined>;
  ship: (country?: Country) => void;
  start: () => () => void;
}

const RETIMED = new Set<string>(["PICKUP_TIME_GONE", "PICKUP_NOT_OFFERED"]);

interface Extra {
  accepted: boolean;
  leaving: boolean;
  refusal: Refusal | undefined;
  termsId: string | null;
}

interface Choice {
  at: Date | undefined;
  country: Country | undefined;
  locationId: string | undefined;
  method: Method;
}

const shipToOf = (
  choice: Choice,
  quote: Quote | undefined,
  countries: Country[],
) => choice.country ?? quote?.shipping?.country ?? countries[0];

const timeOf = (choice: Choice, quote: Quote | undefined) => {
  const times = quote?.pickup?.times ?? [];
  const chosen = choice.at?.getTime();
  return times.find((time) => time.getTime() === chosen) ?? times[0];
};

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
    const at = timeOf(choice, quote);
    return quote.pickup && at
      ? { delivery: { method: "PICKUP", locationId: quote.pickup.id, at } }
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
    country: undefined,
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
  quoted.subscribe(notify);
  extra.subscribe(notify);

  const choose = (next: Partial<Choice>) => {
    choice = { ...choice, ...next };
    notify();
    quoted.setDelivery(deliveryOf(choice));
  };

  const refuse = (
    code:
      | LocalCode
      | "STORE_NOT_READY"
      | "STRIPE_UNAVAILABLE"
      | "SHIPPING_ADDRESS_REQUIRED",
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
    if (code && RETIMED.has(code)) {
      choose({ at: undefined });
    }
    await quoted.price();
  };

  const order = async ({ address: typed, email, name }: Buyer) => {
    if (!inBrowser()) {
      refuse("NOT_IN_BROWSER");
      return;
    }
    const { quote } = quoted.get();
    const { accepted, termsId } = extra.get();
    if (!accepted) {
      refuse("TERMS_NOT_ACCEPTED");
      return;
    }
    if (!(quote && termsId)) {
      refuse("STORE_NOT_READY");
      return;
    }
    const sent = sentOf(choice, quote, countries, typed);
    if ("refusal" in sent) {
      refuse(sent.refusal);
      return;
    }
    const { delivery } = sent;
    const sentAddress =
      delivery.method === "HOME" ? JSON.stringify(delivery.address) : "";
    extra.set({ refusal: undefined, leaving: true });
    const { data, error } = await rechop.checkout(
      {
        guest: { ...rechop.cart.get(), email, name },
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
    );
    if (error) {
      await refused(error, sentAddress);
      return;
    }
    rechop.cart.setReplaces(data.order.id);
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
    ship: (country) => choose({ method: "HOME", ...(country && { country }) }),
    collect: (locationId) =>
      choose({
        method: "PICKUP",
        locationId:
          locationId ?? choice.locationId ?? firstOpen(quoted.get().quote),
        at: undefined,
      }),
    pickTime: (at) => choose({ at }),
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
