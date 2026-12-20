import { defineRoute, notFound } from "@teyik0/furin";

import { api, shopHeaders } from "../../lib/api";
import { authClient } from "../../lib/auth";
import { readMapsKey } from "../../lib/maps";
import {
  chosenCountry,
  countriesOf,
  COUNTRY_COOKIE,
  visitorHeaders,
} from "../../lib/shipping";
import { m } from "../../paraglide/messages";
import { LISTED } from "../account/components/orders";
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
    const [cart, session] = await Promise.all([
      api.stores({ storeId: store.id }).cart.get({
        headers: visitor,
        query: {
          country: chosenCountry(store, cookie[COUNTRY_COOKIE]?.value),
          locale,
        },
      }),
      authClient.getSession({ fetchOptions: { headers: visitor } }),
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
      headers: { ...visitor, ...shopHeaders(site) },
    });
    if (last.error) {
      log.warn("The last address could not be read", {
        orders: { status: last.error.status },
      });
    }
    return {
      cart: cart.data,
      countries: countriesOf(store),
      name: session.data?.user.name,
      saved: last.data?.[0]?.shippingAddress ?? null,
      mapsKey: readMapsKey(),
      storeId: store.id,
    };
  })
  .head(() => ({
    meta: [
      { title: m.checkout_meta_title() },
      { name: "description", content: m.checkout_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ cart, countries, locale, mapsKey, name, saved, storeId }) => (
    <Checkout
      countries={countries}
      initial={cart}
      locale={locale}
      mapsKey={mapsKey}
      name={name}
      saved={saved}
      storeId={storeId}
    />
  ));
