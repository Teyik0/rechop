import type { Country } from "@rechop/sdk";

import { m } from "../paraglide/messages";
import { formatRoundPrice } from "./format";
import type { Store } from "./types";

export const COUNTRY_COOKIE = "country";

export const rememberCountry = (value: Country) =>
  window.cookieStore?.set({
    name: COUNTRY_COOKIE,
    value,
    path: "/",
    sameSite: "lax",
    expires: Date.now() + 31_536_000_000,
  });

export const countriesOf = ({ shipping }: Pick<Store, "shipping">) =>
  shipping.map((rate) => rate.country);

export const chosenCountry = (
  store: Pick<Store, "shipping">,
  remembered: unknown,
) => countriesOf(store).find((code) => code === remembered);

export interface ShippingOffer {
  currency: Store["currency"];
  freeFrom: number | null;
  from: number | null;
}

export const shippingOf = ({
  currency,
  freeShippingFrom,
  shipping,
}: Store): ShippingOffer => {
  const amounts = shipping.map(({ amount }) => amount);
  return {
    currency,
    from: amounts.length ? Math.min(...amounts) : null,
    freeFrom:
      amounts.length && amounts.every((amount) => amount === 0)
        ? 0
        : freeShippingFrom,
  };
};

export const shippingPromise = ({
  currency,
  from,
  freeFrom,
}: ShippingOffer) => {
  if (from === null) {
    return null;
  }
  if (freeFrom === null) {
    return {
      title: m.common_shipping(),
      detail: m.common_shipping_from({
        amount: formatRoundPrice(from, currency),
      }),
    };
  }
  return {
    title: m.common_shipping_free(),
    detail: freeFrom
      ? m.common_shipping_free_from({
          amount: formatRoundPrice(freeFrom, currency),
        })
      : m.common_shipping_free_always(),
  };
};
