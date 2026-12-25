import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { api, shopHeaders } from "../../lib/api";
import { authClient } from "../../lib/auth";
import {
  chosenCountry,
  countriesOf,
  COUNTRY_COOKIE,
  visitorHeaders,
} from "../../lib/shipping";
import { textLink } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { Checkout } from "./components/checkout";

export const route = defineRoute("/checkout/")
  .config({ mode: "ssr" })
  .loader(async ({ cookie, headers, locale, log, redirect, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const visitor = visitorHeaders(headers);
    const shop = api.stores({ storeId: store.id });
    const asShopper = { ...visitor, ...shopHeaders(site) };
    const [cart, session, legal] = await Promise.all([
      shop.cart.get({
        headers: asShopper,
        query: {
          country: chosenCountry(store, cookie[COUNTRY_COOKIE]?.value),
          locale,
        },
      }),
      authClient.getSession({ fetchOptions: { headers: visitor } }),
      shop.legal.get({ query: { locale } }),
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
    if (legal.error) {
      throw legal.error;
    }
    if (cart.data.blockedBy) {
      throw redirect(`/${locale}/cart`);
    }
    const last = await shop.orders.get({
      query: { delivery: "HOME", take: 1 },
      headers: asShopper,
    });
    if (last.error) {
      log.warn("The last address could not be read", {
        orders: { status: last.error.status },
      });
    }
    const shipped = last.data?.[0]?.delivery;
    return {
      cart: cart.data,
      countries: countriesOf(store),
      name: session.data?.user.name,
      saved: shipped?.method === "HOME" ? shipped.address : null,
      storeId: store.id,
      termsId: legal.data.terms?.id,
    };
  })
  .head(() => ({
    meta: [
      { title: m.checkout_meta_title() },
      { name: "description", content: m.checkout_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ cart, countries, locale, name, saved, storeId, termsId }) =>
    termsId ? (
      <Checkout
        countries={countries}
        initial={cart}
        locale={locale}
        name={name}
        saved={saved}
        storeId={storeId}
        termsId={termsId}
      />
    ) : (
      <section
        aria-labelledby="titre"
        className="px-gutter grid gap-6 pt-30 md:pt-36"
        data-header="ink"
      >
        <h1
          className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
          id="titre"
        >
          {m.checkout_title()}
        </h1>
        <p role="alert">{m.cart_error_store_not_ready()}</p>
        <p>
          <Link className={textLink} to="/cart">
            {m.checkout_edit_cart()}
          </Link>
        </p>
      </section>
    ),
  );
