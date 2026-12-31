import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { pageError } from "../../lib/page-error";
import { rechop } from "../../lib/rechop";
import { chosenCountry, COUNTRY_COOKIE } from "../../lib/shipping";
import { textLink } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { ShopCheckout } from "./components/shop-checkout";

export const route = defineRoute("/checkout/")
  .config({ mode: "ssr" })
  .loader(async ({ cookie, locale }) => {
    const [{ data: store, error }, legal] = await Promise.all([
      rechop.store(),
      rechop.legal({ locale }),
    ]);
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw pageError(error);
    }
    if (legal.error) {
      throw pageError(legal.error);
    }
    return {
      country: chosenCountry(store, cookie[COUNTRY_COOKIE]?.value),
      rates: store.shipping,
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
  .page(({ country, locale, rates, termsId }) =>
    termsId ? (
      <ShopCheckout
        locale={locale}
        rates={rates}
        remembered={country}
        termsId={termsId}
      />
    ) : (
      <NotReady />
    ),
  );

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
