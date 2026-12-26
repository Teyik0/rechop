import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type { deliveryAddress } from "@rechop/server/modules/orders/model";
import type { country } from "@rechop/server/modules/stores/model";
import { useRef, useState, useTransition } from "react";

import { api } from "../../../lib/api";
import { codeOf } from "../../../lib/cart";
import { cartError } from "../../../lib/refusals";
import { rememberCountry } from "../../../lib/shipping";
import type { Failure, Sent } from "./checkout";
import { Checkout, failureOf } from "./checkout";

const newTerms = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  "termsId" in body &&
  typeof body.termsId === "string"
    ? body.termsId
    : undefined;

export function AccountCheckout({
  countries,
  initial,
  locale,
  name,
  saved,
  storeId,
  termsId: shownTermsId,
}: {
  countries: country[];
  initial: Cart;
  locale: languageCode;
  name?: string;
  saved: deliveryAddress | null;
  storeId: string;
  termsId: string;
}) {
  const [cart, setCart] = useState(initial);
  const [termsId, setTermsId] = useState(shownTermsId);
  const [shipped, setShipped] = useState(initial.shipping?.country);
  const [place, setPlace] = useState(initial.pickup?.id);
  const [collecting, setCollecting] = useState(!shipped);
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<Failure>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [pending, start] = useTransition();
  const latest = useRef(0);
  const priced = useRef({ collecting, place, shipped });

  const price = (
    to:
      | { country: country; delivery: "HOME" }
      | { delivery: "PICKUP"; locationId: string },
  ) => {
    latest.current += 1;
    const read = latest.current;
    setFailure(undefined);
    start(async () => {
      const { data, error: failed } = await api
        .stores({ storeId })
        .cart.get({ query: { ...to, locale } });
      if (read !== latest.current) {
        return;
      }
      if (failed) {
        setShipped(priced.current.shipped);
        setPlace(priced.current.place);
        setCollecting(priced.current.collecting);
        setError(cartError(codeOf(failed.value)));
        return;
      }
      setCart(data);
      const at = data.pickup?.id;
      setPlace(at);
      if ("country" in to) {
        priced.current = {
          collecting: false,
          place: at,
          shipped: to.country,
        };
        setError(undefined);
        rememberCountry(to.country);
      } else {
        priced.current = { ...priced.current, collecting: true, place: at };
        setError(at ? undefined : cartError("PICKUP_NOT_OFFERED"));
      }
    });
  };

  const shipTo = (chosen: country) => {
    setShipped(chosen);
    setCollecting(false);
    price({ country: chosen, delivery: "HOME" });
  };
  const collectAt = (locationId: string) => {
    setPlace(locationId);
    setCollecting(true);
    price({ delivery: "PICKUP", locationId });
  };

  const refuse = (body: unknown, delivery: Sent["delivery"]) => {
    const code = codeOf(body);
    setUnconfirmed(code === "ADDRESS_UNCONFIRMED");
    if (
      delivery?.method === "PICKUP" &&
      (code === "PICKUP_NOT_OFFERED" || code === "PICKUP_TIME_GONE")
    ) {
      collectAt(delivery.locationId);
      return;
    }
    const inForce = newTerms(body);
    if (inForce) {
      setTermsId(inForce);
    }
    if (code !== "ADDRESS_UNCONFIRMED") {
      setFailure(failureOf(code, cartError(code)));
    }
  };

  const order = async (sent: Sent) => {
    setFailure(undefined);
    const site = `${window.location.origin}/${locale}`;
    const { data, error: refused } = await api
      .stores({ storeId })
      .checkout.post(
        {
          ...sent,
          returnUrl: `${site}/checkout/success`,
          cancelUrl: `${site}/cart`,
          withdrawalUrl: `${site}/withdrawal`,
          termsId,
          expected: {
            total: cart.totalAmount,
            currency: cart.currency,
            ...(cart.pickup ? {} : { maxDays: cart.shipping?.maxDays }),
          },
        },
        { query: { locale } },
      );
    if (refused) {
      refuse(refused.value, sent.delivery);
      return;
    }
    setUnconfirmed(false);
    if (!data.checkoutUrl) {
      setFailure(
        failureOf("STRIPE_UNAVAILABLE", cartError("STRIPE_UNAVAILABLE")),
      );
      return;
    }
    setLeaving(true);
    window.location.assign(data.checkoutUrl);
  };

  return (
    <Checkout
      cart={cart}
      collecting={collecting}
      contact={undefined}
      countries={countries}
      error={error}
      failure={failure}
      leaving={leaving}
      name={name}
      onCollect={collectAt}
      onContact={() => undefined}
      onOrder={order}
      onShip={shipTo}
      pending={pending}
      place={place}
      saved={saved}
      shipped={shipped}
      termsId={termsId}
      unconfirmed={unconfirmed}
    />
  );
}
