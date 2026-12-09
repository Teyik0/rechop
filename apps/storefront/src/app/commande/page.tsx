import { defineRoute } from "@teyik0/furin";

import { api } from "../../lib/api";
import { authClient } from "../../lib/auth";
import { countOf } from "../../lib/cart";
import { formatPrice } from "../../lib/format";
import { storeLocale } from "../../lib/locale";
import { readMapsKey } from "../../lib/maps";
import { textLink } from "../../lib/styles";
import { LISTED } from "../compte/components/orders";
import { Totals } from "../panier/components/summary";
import { AddressForm } from "./components/address-form";

export const route = defineRoute("/commande/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const locale = await storeLocale();
    const cookie = { cookie: headers.cookie ?? "" };
    const [cart, session] = await Promise.all([
      api.account.cart.get({ headers: cookie, query: { locale } }),
      authClient.getSession({ fetchOptions: { headers: cookie } }),
    ]);
    if (cart.error?.status === 401) {
      throw redirect("/connexion?retour=/commande");
    }
    if (cart.error) {
      throw cart.error;
    }
    if (session.error) {
      throw new Error(session.error.message);
    }
    if (cart.data.blockedBy) {
      throw redirect("/panier");
    }
    const last = await api.orders.get({
      query: { status: LISTED, take: 1, userId: session.data?.user.id ?? "" },
      headers: cookie,
    });
    return {
      cart: cart.data,
      locale,
      name: session.data?.user.name,
      saved: last.data?.[0]?.shippingAddress ?? null,
      mapsKey: readMapsKey(),
    };
  })
  .head(() => ({
    meta: [
      { title: "Commande — Spice World" },
      {
        name: "description",
        content:
          "Finalisez votre commande Spice World : livraison et paiement.",
      },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ cart, locale, mapsKey, name, saved }) => (
    <section
      aria-labelledby="titre"
      className="px-gutter grid gap-10 pt-30 md:grid-cols-[minmax(0,7fr)_minmax(320px,4fr)] md:gap-14 md:pt-36"
      data-header="ink"
    >
      <div className="grid content-start gap-8">
        <header className="border-ink grid gap-2 border-b pb-5">
          <p className="text-label uppercase opacity-80">
            Étape 1 sur 2 · Paiement ensuite
          </p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
            id="titre"
          >
            Livraison
          </h1>
        </header>
        <AddressForm
          locale={locale}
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
          {countOf(cart.lines)}{" "}
          {countOf(cart.lines) > 1 ? "articles" : "article"}
        </h2>
        <ul className="grid gap-2.5 text-[15px]">
          {cart.lines.map((line) => (
            <li
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-4"
              key={line.id ?? line.variantId}
            >
              <span>
                {line.productName}
                <span className="text-pebble">
                  {line.variantName ? ` · ${line.variantName}` : null} ×{" "}
                  {line.quantity}
                </span>
              </span>
              <span className="tabular-nums">
                {formatPrice(line.totalPrice)}
              </span>
            </li>
          ))}
        </ul>
        <Totals cart={cart} />
        <a className={`${textLink} text-pebble`} href="/panier">
          Modifier le panier
        </a>
      </aside>
    </section>
  ));
