import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { api, shopHeaders } from "../../lib/api";
import { authClient } from "../../lib/auth";
import { countOf } from "../../lib/cart";
import { formatPrice } from "../../lib/format";
import { readMapsKey } from "../../lib/maps";
import { textLink } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { LISTED } from "../account/components/orders";
import { Totals } from "../cart/components/summary";
import { AddressForm } from "./components/address-form";

export const route = defineRoute("/checkout/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, locale, log, redirect, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const cookie = { cookie: headers.cookie ?? "" };
    const [cart, session] = await Promise.all([
      api
        .stores({ storeId: store.id })
        .cart.get({ headers: cookie, query: { locale } }),
      authClient.getSession({ fetchOptions: { headers: cookie } }),
    ]);
    if (cart.error?.status === 401) {
      throw redirect(`/${locale}/sign-in?returnTo=/checkout`);
    }
    if (cart.error) {
      throw cart.error;
    }
    if (session.error) {
      throw new Error(session.error.message);
    }
    if (cart.data.blockedBy) {
      throw redirect(`/${locale}/cart`);
    }
    const last = await api.orders.get({
      query: { status: LISTED, take: 1, userId: session.data?.user.id ?? "" },
      headers: { ...cookie, ...shopHeaders(site) },
    });
    if (last.error) {
      log.warn("The last address could not be read", {
        orders: { status: last.error.status },
      });
    }
    return {
      cart: cart.data,
      name: session.data?.user.name,
      saved: last.data?.[0]?.shippingAddress ?? null,
      mapsKey: readMapsKey(),
    };
  })
  .head(() => ({
    meta: [
      { title: m.checkout_meta_title() },
      { name: "description", content: m.checkout_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ cart, mapsKey, name, saved }) => (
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
        <AddressForm
          expected={{ total: cart.totalAmount, currency: cart.currency }}
          mapsKey={mapsKey}
          name={name}
          saved={saved}
        />
      </div>
      <aside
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
  ));
