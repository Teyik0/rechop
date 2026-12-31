import "./globals.css";
import "../lib/i18n";
import { defineRootRoute, HeadContent, notFound, Scripts } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { CartLink } from "../components/cart-link";
import { ErrorScreen } from "../components/error";
import { GoogleReturn } from "../components/google-return";
import { languageOf, Languages } from "../components/languages";
import { NotFound } from "../components/not-found";
import { OpeningHours } from "../components/opening-hours";
import { ShopperProvider } from "../components/shopper";
import { shopLocales } from "../lib/locales";
import { localBusiness } from "../lib/opening-hours";
import { pageError } from "../lib/page-error";
import { env, rechop } from "../lib/rechop";
import type { ShippingOffer } from "../lib/shipping";
import { shippingOf, shippingPromise } from "../lib/shipping";
import { m } from "../paraglide/messages";

export const route = defineRootRoute()
  .config({ mode: "isr", revalidate: 60, expire: 120 })
  .loader(async () => {
    const [{ data: store, error }, places] = await Promise.all([
      rechop.store(),
      rechop.locations(),
    ]);
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw pageError(error);
    }
    if (places.error) {
      throw pageError(places.error);
    }
    return {
      apiUrl: env.RECHOP_API_URL,
      googleSignIn: store.googleSignIn,
      languages: shopLocales(store.locales).locales.map(languageOf),
      locations: places.data,
      shipping: shippingOf(store),
      storeId: store.id,
      storeName: store.name,
      url: env.SITE_URL,
    };
  })
  .head(({ locations, storeName, url }) => ({
    meta: [{ title: storeName }],
    scripts: locations
      .flatMap((location) => localBusiness(location, { storeName, url }) ?? [])
      .map((business) => ({
        type: "application/ld+json",
        children: JSON.stringify(business).replaceAll("<", "\\u003c"),
      })),
  }))
  .notFound(NotFound)
  .error(ErrorScreen)
  .layout(
    ({
      apiUrl,
      children,
      googleSignIn,
      languages,
      locale,
      locations,
      shipping,
      storeId,
      storeName,
    }) => (
      <html
        className="scroll-smooth scheme-light motion-reduce:scroll-auto"
        lang={locale}
      >
        <head>
          <meta content="#4b4c4d" name="theme-color" />
          <link
            as="font"
            crossOrigin=""
            href="/public/fonts/hanken-grotesk.woff2"
            rel="preload"
            type="font/woff2"
          />
          <link
            as="image"
            fetchPriority="high"
            href="/public/img/clouds.webp"
            rel="preload"
            type="image/webp"
          />
          <link
            as="image"
            href="/public/img/grain.webp"
            rel="preload"
            type="image/webp"
          />
          <style>{FONTS}</style>
          <HeadContent />
        </head>
        <body className="group/body bg-fog text-ink text-[15px]/[1.6] antialiased">
          <ShopperProvider
            apiUrl={apiUrl}
            googleOffered={googleSignIn}
            storeId={storeId}
          >
            <a
              className="left-gutter bg-ink text-soft absolute -top-25 z-2 px-3.5 py-2.5 focus:top-2"
              href="#contenu"
            >
              {m.common_skip_to_content()}
            </a>
            <header className="text-soft group-has-[[data-header=ink]]/body:text-ink absolute inset-x-0 top-0 z-1">
              <p className="bg-night px-gutter text-label text-pebble py-2 text-center uppercase">
                <Banner shipping={shipping} />
              </p>
              <nav
                aria-label={m.common_main_nav()}
                className="px-gutter flex items-center justify-between gap-4 py-5 sm:gap-6"
              >
                <Link
                  className={`${logo} whitespace-nowrap max-sm:text-[17px]`}
                  to="/"
                  translate="no"
                >
                  {storeName}
                </Link>
                <span className="text-label flex gap-3.5 whitespace-nowrap uppercase sm:gap-7">
                  <Link className={navLink} to="/collection">
                    {m.common_nav_catalog()}
                  </Link>
                  <Link
                    className={`${navLink} max-sm:hidden`}
                    search={{ kind: "BUNDLE" }}
                    to="/collection"
                  >
                    {m.common_nav_packs()}
                  </Link>
                  <Link className={navLink} to="/account">
                    {m.common_nav_account()}
                  </Link>
                  <CartLink className={navLink} />
                  <Languages languages={languages} />
                </span>
              </nav>
            </header>
            <main id="contenu">{children}</main>
            <footer className="bg-night px-gutter text-ash mt-24 grid gap-2 py-10">
              <OpeningHours locations={locations} />
              <p className={`${logo} text-bone`} translate="no">
                {storeName}
              </p>
              <p>{m.common_footer_tagline()}</p>
              <p className="flex flex-wrap gap-x-6">
                <Link className={navLink} to="/legal">
                  {m.legal_title()}
                </Link>
                <Link className={navLink} to="/terms">
                  {m.legal_terms_title()}
                </Link>
                <Link className={navLink} to="/privacy">
                  {m.legal_privacy_title()}
                </Link>
              </p>
              <p>
                <Link
                  className={`${navLink} text-bone underline`}
                  to="/withdrawal"
                >
                  {m.withdrawal_open()}
                </Link>
              </p>
              <p className="text-label uppercase">© 2026 {storeName}</p>
            </footer>
            <GoogleReturn />
          </ShopperProvider>
          <Scripts />
        </body>
      </html>
    ),
  );

function Banner({ shipping }: { shipping: ShippingOffer }) {
  const promise = shippingPromise(shipping);
  return promise
    ? `${promise.title} ${promise.detail}`
    : m.home_promise_dispatch();
}

const FONTS =
  "@font-face{font-family:'Hanken Grotesk';src:url(/public/fonts/hanken-grotesk.woff2) format(woff2);font-weight:300 600;font-display:swap}:root{--clouds:url(/public/img/clouds.webp);--grain:url(/public/img/grain.webp)}";

const navLink = "py-2 underline-offset-4 hover:underline";

const logo = "font-medium text-xl/none tracking-[-0.02em]";
