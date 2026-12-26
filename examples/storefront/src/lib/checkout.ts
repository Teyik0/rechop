import { useEffect, useState } from "react";

import { rememberOrder } from "./cart";
import type { Delivery } from "./quote";
import { useQuote } from "./quote";
import type { Address, CheckoutBody, Country, Problem, Quote } from "./rechop";
import { extraOf, reach, rechop, STORE_ID } from "./rechop";
import { useShop } from "./shop";
import { refusalOf } from "./texts";

export type Method = "HOME" | "PICKUP";

export interface Typed {
  address: Omit<Address, "country">;
  email: string;
  name: string;
}

const RETIMED = new Set(["PICKUP_TIME_GONE", "PICKUP_NOT_OFFERED"]);

const deliveryOf = (
  quote: Quote,
  method: Method,
  address: Address | undefined,
  at: string | undefined,
): CheckoutBody["delivery"] | undefined => {
  const place = quote.pickup;
  const time = at && place?.times.includes(at) ? at : place?.times[0];
  if (method === "PICKUP") {
    return place && time
      ? { method: "PICKUP", locationId: place.id, at: time }
      : undefined;
  }
  return address && { method: "HOME", address };
};

export const useCheckout = (shownTermsId: string | null) => {
  const { locale, prefix, store, texts } = useShop();
  const countries = store.shipping.map((rate) => rate.country);
  const [method, setMethod] = useState<Method>(
    countries.length ? "HOME" : "PICKUP",
  );
  const [country, setCountry] = useState<Country>();
  const [place, setPlace] = useState<string>();
  const [at, setAt] = useState<string>();
  const [termsId, setTermsId] = useState(shownTermsId);
  const [accepted, setAccepted] = useState(false);
  const [doubtful, setDoubtful] = useState<string>();
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [leaving, setLeaving] = useState(false);
  const delivery: Delivery =
    method === "PICKUP" && place
      ? { delivery: "PICKUP", locationId: place }
      : { ...(country && { country }) };
  const quoted = useQuote(delivery);
  const { cart, price, quote } = quoted;
  const shipTo = country ?? quote?.shipping?.country ?? countries[0];

  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setLeaving(false);
      }
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  const collectAt = (locationId: string | undefined) => {
    setMethod("PICKUP");
    setPlace(locationId);
    setAt(undefined);
  };

  const refuse = async (refused: Problem, typed: string) => {
    setRefusal(refusalOf(texts, refused));
    if (refused.code === "ADDRESS_UNCONFIRMED") {
      setRefusal(texts.addressCheck);
      setDoubtful(typed);
      return;
    }
    if (refused.code === "TERMS_CHANGED") {
      const current = extraOf(refused, "termsId");
      setTermsId(typeof current === "string" ? current : null);
      setAccepted(false);
      return;
    }
    if (refused.code === "ORDER_NOT_REPLACEABLE") {
      rememberOrder(undefined);
      return;
    }
    if (refused.code && RETIMED.has(refused.code)) {
      setAt(undefined);
    }
    await price();
  };

  const order = async ({ address: typedAddress, email, name }: Typed) => {
    const address = shipTo && { ...typedAddress, country: shipTo };
    const sent = quote && deliveryOf(quote, method, address, at);
    if (!accepted) {
      setRefusal(texts.mustAccept);
      return;
    }
    if (!(quote && termsId)) {
      setRefusal(texts.refusals.STORE_NOT_READY);
      return;
    }
    if (!sent) {
      setRefusal(method === "PICKUP" ? texts.pickupClosed : texts.noDelivery);
      return;
    }
    const typed = JSON.stringify(address);
    const site = `${window.location.origin}${prefix ? `/${prefix}` : ""}`;
    setRefusal(undefined);
    setLeaving(true);
    const { data, error } = await reach(() =>
      rechop.POST("/stores/{storeId}/checkout", {
        params: { path: { storeId: STORE_ID }, query: { locale } },
        body: {
          guest: { ...cart, email, name },
          delivery: sent,
          ...(sent.method === "HOME" &&
            doubtful === typed && { addressConfirmed: true }),
          termsId,
          expected: {
            total: quote.totalAmount,
            currency: quote.currency,
            ...(sent.method === "HOME" &&
              quote.shipping && { maxDays: quote.shipping.maxDays }),
          },
          returnUrl: `${site}/thanks`,
          cancelUrl: `${site}/cart`,
          withdrawalUrl: `${site}/withdrawal`,
        },
      }),
    );
    if (error) {
      setLeaving(false);
      await refuse(error, typed);
      return;
    }
    rememberOrder(data.order.id);
    if (!data.checkoutUrl) {
      setLeaving(false);
      setRefusal(texts.refusals.STRIPE_UNAVAILABLE);
      return;
    }
    window.location.assign(data.checkoutUrl);
  };

  return {
    ...quoted,
    accepted,
    at,
    collectAt,
    confirming: Boolean(doubtful) && refusal === texts.addressCheck,
    countries,
    leaving,
    method,
    order,
    place,
    refusal,
    setAccepted,
    setAt,
    setCountry,
    setMethod,
    shipTo,
  };
};
