import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { api, pageError, rechopOf, shopHeaders } from "../../lib/api";
import { authClient } from "../../lib/auth";
import {
  chosenCountry,
  countriesOf,
  COUNTRY_COOKIE,
  visitorHeaders,
} from "../../lib/shipping";
import { textLink } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { AccountCheckout } from "./components/account-checkout";
import { GuestCheckout } from "./components/guest-checkout";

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
    const country = chosenCountry(store, cookie[COUNTRY_COOKIE]?.value);
    const shop = api.stores({ storeId: store.id });
    const asShopper = { ...visitor, ...shopHeaders(site) };
    const [cart, session, legal] = await Promise.all([
      shop.cart.get({
        headers: asShopper,
        query: { country, locale },
      }),
      authClient.getSession({ fetchOptions: { headers: visitor } }),
      rechopOf(store.id).legal({ locale }),
    ]);
    if (legal.error) {
      throw pageError(legal.error);
    }
    const shown = {
      countries: countriesOf(store),
      country,
      rates: store.shipping,
      storeId: store.id,
      termsId: legal.data.terms?.id,
    };
    if (cart.error?.status === 401) {
      return { ...shown, account: null };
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
    const last = await shop.orders.get({
      query: { delivery: "HOME", guest: false, take: 1 },
      headers: asShopper,
    });
    if (last.error) {
      log.warn("The last address could not be read", {
        orders: { status: last.error.status },
      });
    }
    const shipped = last.data?.[0]?.delivery;
    return {
      ...shown,
      account: {
        cart: cart.data,
        name: session.data?.user.name,
        saved: shipped?.method === "HOME" ? shipped.address : null,
      },
    };
  })
  .head(() => ({
    meta: [
      { title: m.checkout_meta_title() },
      { name: "description", content: m.checkout_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ account, countries, country, locale, rates, storeId, termsId }) => {
    if (!termsId) {
      return <NotReady />;
    }
    return account ? (
      <AccountCheckout
        countries={countries}
        initial={account.cart}
        locale={locale}
        name={account.name}
        saved={account.saved}
        storeId={storeId}
        termsId={termsId}
      />
    ) : (
      <GuestCheckout
        locale={locale}
        rates={rates}
        remembered={country}
        storeId={storeId}
        termsId={termsId}
      />
    );
  });

const NotReady = () => (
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
);
