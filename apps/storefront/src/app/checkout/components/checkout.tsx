import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type { orderResult } from "@rechop/server/modules/orders/model";
import type { country } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";
import { useRef, useState, useTransition } from "react";

import { api } from "../../../lib/api";
import { cartError, countOf } from "../../../lib/cart";
import { formatPrice } from "../../../lib/format";
import { rememberCountry } from "../../../lib/shipping";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Totals } from "../../cart/components/summary";
import { AddressForm } from "./address-form";

export function Checkout({
  countries,
  initial,
  locale,
  name,
  saved,
  storeId,
  termsId,
}: {
  countries: country[];
  initial: Cart;
  locale: languageCode;
  name?: string;
  saved: orderResult["shippingAddress"];
  storeId: string;
  termsId?: string;
}) {
  const [cart, setCart] = useState(initial);
  const [picked, setPicked] = useState(initial.shipping?.country);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const latest = useRef(0);

  const shipTo = (chosen: country) => {
    latest.current += 1;
    const read = latest.current;
    setPicked(chosen);
    start(async () => {
      const { data, error: failure } = await api
        .stores({ storeId })
        .cart.get({ query: { country: chosen, locale } });
      if (read !== latest.current) {
        return;
      }
      if (failure) {
        setPicked(cart.shipping?.country);
        setError(cartError());
        return;
      }
      setError(undefined);
      setCart(data);
      rememberCountry(chosen);
    });
  };

  return (
    <section
      aria-labelledby="titre"
      className="px-gutter grid gap-10 pt-30 md:grid-cols-[minmax(0,7fr)_minmax(320px,4fr)] md:gap-14 md:pt-36"
      data-header="ink"
    >
      <div className="grid content-start gap-8">
        <header className="border-ink grid gap-2 border-b pb-5">
          <p className="text-label uppercase opacity-80">{m.checkout_step()}</p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
            id="titre"
          >
            {m.checkout_title()}
          </h1>
        </header>
        {error ? (
          <p className="text-ember text-[13px]" role="alert">
            {error}
          </p>
        ) : null}
        {termsId ? null : (
          <p className="text-ember text-[13px]" role="alert">
            {cartError("STORE_NOT_READY")}
          </p>
        )}
        {picked && termsId ? (
          <AddressForm
            countries={countries}
            country={picked}
            expected={{
              total: cart.totalAmount,
              currency: cart.currency,
              maxDays: cart.shipping?.maxDays,
            }}
            name={name}
            onCountry={shipTo}
            pricing={pending}
            saved={saved}
            storeId={storeId}
            termsId={termsId}
          />
        ) : null}
      </div>
      <aside
        aria-busy={pending}
        aria-labelledby="recap"
        className="fog bg-night text-soft grid gap-6 p-6 md:sticky md:top-6 md:self-start md:p-8"
      >
        <h2 className="text-label text-pebble uppercase" id="recap">
          {m.checkout_items({ count: countOf(cart.lines) })}
        </h2>
        <ul className="grid gap-2.5 text-[15px]">
          {cart.lines.map((line) => (
            <li
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-4"
              key={line.giftOf ?? line.id ?? line.variantId}
            >
              <span>
                {line.productName}
                <span className="text-pebble">
                  {line.variantName ? ` · ${line.variantName}` : null} ×{" "}
                  {line.quantity}
                </span>
              </span>
              <span className="tabular-nums">
                {line.giftOf
                  ? m.cart_line_gift()
                  : formatPrice(line.totalPrice, cart.currency)}
              </span>
            </li>
          ))}
        </ul>
        <Totals cart={cart} />
        <Link className={`${textLink} text-pebble`} to="/cart">
          {m.checkout_edit_cart()}
        </Link>
      </aside>
    </section>
  );
}
