import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { country } from "@rechop/server/modules/stores/model";
import { useNavigate } from "@teyik0/furin/link";
import type { ComponentProps } from "react";
import { useEffect, useState } from "react";

import { api } from "../../../lib/api";
import { cartError, guestCart } from "../../../lib/cart";
import { m } from "../../../paraglide/messages";
import { Checkout } from "./checkout";

export function GuestCheckout({
  locale,
  remembered,
  storeId,
  ...checkout
}: Pick<
  ComponentProps<typeof Checkout>,
  "countries" | "locale" | "storeId" | "termsId"
> & { remembered: country | undefined }) {
  const navigate = useNavigate();
  const [cart, setCart] = useState<Cart>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let left = false;
    const read = async () => {
      const guest = await guestCart();
      if (left) {
        return;
      }
      if (!guest) {
        setError(cartError());
        return;
      }
      if (!guest.items.length) {
        navigate({ to: "/cart", replace: true });
        return;
      }
      const { data, error: failed } = await api
        .stores({ storeId })
        .cart.quote.post(guest, { query: { country: remembered, locale } });
      if (left) {
        return;
      }
      if (failed || data.blockedBy) {
        navigate({ to: "/cart", replace: true });
        return;
      }
      setCart(data);
    };
    read();
    return () => {
      left = true;
    };
  }, [locale, navigate, remembered, storeId]);

  return cart ? (
    <Checkout
      {...checkout}
      initial={cart}
      locale={locale}
      saved={null}
      signedIn={false}
      storeId={storeId}
    />
  ) : (
    <section
      aria-busy={!error}
      aria-labelledby="titre"
      className="px-gutter grid min-h-svh content-start gap-6 pt-30 md:pt-36"
      data-header="ink"
    >
      <h1
        className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
        id="titre"
      >
        {m.checkout_title()}
      </h1>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
