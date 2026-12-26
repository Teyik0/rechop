import type { appItem } from "@rechop/server/modules/account/model";
import type {
  cart as Cart,
  quoteBody,
} from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Await, defer, defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useEffect, useState, useTransition } from "react";

import { api, shopHeaders } from "../../lib/api";
import {
  CART_CHANGE,
  cartError,
  codeOf,
  countOf,
  guestCart,
  guestItems,
  itemKey,
  itemOf,
  keepQuoted,
  saveGuestItems,
  withGuestCart,
  withQuantity,
} from "../../lib/cart";
import { formatPrice } from "../../lib/format";
import {
  chosenCountry,
  countriesOf,
  COUNTRY_COOKIE,
  rememberCountry,
  visitorHeaders,
} from "../../lib/shipping";
import { ghost, solid, textLink } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { Line } from "./components/line";
import { CheckoutLink, Summary } from "./components/summary";

export const route = defineRoute("/cart/")
  .config({ mode: "ssr" })
  .loader(async ({ cookie: cookies, headers, locale, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const visitor = visitorHeaders(headers);
    const country = chosenCountry(store, cookies[COUNTRY_COOKIE]?.value);
    const account = (async () => {
      const [cart, apps] = await Promise.all([
        api.stores({ storeId: store.id }).cart.get({
          headers: { ...visitor, ...shopHeaders(site) },
          query: { country, locale },
        }),
        api.account.apps.get({ headers: visitor }),
      ]);
      if (cart.error?.status === 401) {
        return null;
      }
      if (cart.error) {
        throw cart.error;
      }
      if (apps.error) {
        throw apps.error;
      }
      return { apps: apps.data, cart: cart.data };
    })();
    return defer({
      account,
      countries: countriesOf(store),
      country,
      currency: store.currency,
      freeFrom: store.freeShippingFrom,
      storeId: store.id,
    });
  })
  .head(() => ({
    meta: [
      { title: m.cart_meta_title() },
      { name: "description", content: m.cart_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page((data) => (
    <div className="min-h-svh">
      <Await
        errorElement={
          <Pending>
            <p className="text-ember text-[13px]" role="alert">
              {cartError()}
            </p>
          </Pending>
        }
        fallback={<Pending />}
        resolve={data.account}
      >
        {(resolved) => (
          <Basket
            account={resolved}
            countries={data.countries}
            currency={data.currency}
            freeFrom={data.freeFrom}
            locale={data.locale}
            remembered={data.country}
            storeId={data.storeId}
          />
        )}
      </Await>
    </div>
  ));

const quoteGuest = async (
  storeId: string,
  guest: quoteBody,
  query: { country?: StoreModel.country; locale: languageCode },
) => {
  const { cart } = api.stores({ storeId });
  const { data, error } = await cart.quote.post(guest, { query });
  const refused = codeOf(error?.value);
  if (!(guest.discountCode && refused === "DISCOUNT_ATTEMPTS_EXCEEDED")) {
    return { data };
  }
  const { data: without } = await cart.quote.post(
    { ...guest, discountCode: undefined },
    { query },
  );
  return { codeRefused: cartError(refused), data: without };
};

const empty = (currency: Cart["currency"]): Cart => ({
  lines: [],
  discount: null,
  promotions: [],
  shipping: null,
  currency,
  subtotalAmount: 0,
  discountAmount: 0,
  shippingAmount: 0,
  deliveryMethod: "HOME",
  relay: null,
  pickupLocations: [],
  pickup: null,
  taxScheme: null,
  taxes: [],
  totalAmount: 0,
  blockedBy: null,
});

function Basket({
  account,
  countries,
  currency,
  freeFrom,
  locale,
  remembered,
  storeId,
}: {
  account: { apps: appItem[]; cart: Cart } | null;
  countries: StoreModel.country[];
  currency: Cart["currency"];
  freeFrom: number | null;
  locale: languageCode;
  remembered: StoreModel.country | undefined;
  storeId: string;
}) {
  const signedIn = Boolean(account);
  const [cart, setCart] = useState(account?.cart);
  const [picked, setPicked] = useState({ country: remembered });
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  useEffect(() => {
    const shop = api.stores({ storeId });
    const { country } = picked;
    let latest = 0;
    const syncAccount = () => {
      latest += 1;
      const read = latest;
      start(async () => {
        const { data, error: failure } = await shop.cart.get({
          query: { country, locale },
        });
        if (read !== latest) {
          return;
        }
        setError(failure ? cartError() : undefined);
        if (data) {
          setCart(data);
        }
      });
    };
    const syncGuest = () =>
      start(() =>
        withGuestCart(async () => {
          const guest = await guestCart();
          if (!guest) {
            setError(cartError());
            return;
          }
          const { items } = guest;
          if (!items.length) {
            setCart(empty(currency));
            return;
          }
          const { codeRefused, data } = await quoteGuest(storeId, guest, {
            country,
            locale,
          });
          if (!data) {
            setError(cartError());
            return;
          }
          setError(codeRefused);
          setCart(data);
          if (
            !keepQuoted(
              items,
              data.lines.filter(({ giftOf }) => !giftOf),
            )
          ) {
            setError(cartError());
          }
        }),
      );
    const sync = signedIn ? syncAccount : syncGuest;
    sync();
    window.addEventListener(CART_CHANGE, sync);
    return () => {
      latest += 1;
      window.removeEventListener(CART_CHANGE, sync);
    };
  }, [currency, locale, picked, signedIn, storeId]);

  const update = (line: Cart["lines"][number], quantity: number) =>
    start(async () => {
      if (!(signedIn && line.id)) {
        const saved = await withGuestCart(async () => {
          const items = await guestItems();
          return (
            items !== undefined &&
            saveGuestItems(withQuantity(items, itemOf(line), quantity))
          );
        });
        if (!saved) {
          setError(cartError());
        }
        return;
      }
      const { error: refused } = await api.stores({ storeId }).cart.patch(
        {
          items: quantity
            ? { set: [{ id: line.id, quantity }] }
            : { remove: [line.id] },
        },
        { query: { locale } },
      );
      if (refused) {
        setError(cartError(codeOf(refused.value)));
        return;
      }
      window.dispatchEvent(new Event(CART_CHANGE));
    });

  if (!cart) {
    return (
      <Pending>
        {error ? (
          <p className="text-ember text-[13px]" role="alert">
            {error}
          </p>
        ) : null}
      </Pending>
    );
  }
  if (!cart.lines.length) {
    return <Empty />;
  }
  const count = countOf(cart.lines);
  return (
    <>
      <section
        aria-labelledby="titre"
        className="px-gutter grid gap-10 pt-30 md:grid-cols-[minmax(0,7fr)_minmax(320px,4fr)] md:gap-14 md:pt-36"
        data-header="ink"
      >
        <div className="grid content-start gap-6">
          <header className="border-ink grid gap-2 border-b pb-5">
            <p className="text-label uppercase opacity-80">
              {signedIn ? m.cart_eyebrow_account() : m.cart_eyebrow_guest()}
            </p>
            <h1
              className="text-[clamp(40px,6vw,72px)]/none flex items-baseline gap-4 font-light tracking-[-0.035em]"
              id="titre"
            >
              {m.cart_title()}
              <span className="text-label tracking-[0.16em] uppercase tabular-nums opacity-80">
                {m.cart_items({ count })}
              </span>
            </h1>
          </header>
          {error ? (
            <p className="text-ember text-[13px]" role="alert">
              {error}
            </p>
          ) : null}
          <ul aria-busy={pending} className="-mt-6">
            {cart.lines.map((line) => (
              <Line
                by={
                  line.addedBy &&
                  (account?.apps.find(
                    ({ clientId }) => clientId === line.addedBy,
                  )?.name ??
                    m.cart_assistant_fallback())
                }
                currency={cart.currency}
                gift={
                  line.giftOf &&
                  (cart.promotions.find(
                    ({ discountId }) => discountId === line.giftOf,
                  )?.name ??
                    "")
                }
                key={line.giftOf ?? line.id ?? itemKey(line)}
                line={line}
                onQuantity={(quantity) => update(line, quantity)}
                pending={pending}
              />
            ))}
          </ul>
          <Link className={`${textLink} justify-self-start`} to="/collection">
            {m.cart_continue_shopping()}
          </Link>
        </div>
        <Summary
          cart={cart}
          countries={countries}
          freeFrom={freeFrom}
          locale={locale}
          onCountry={(country) => {
            rememberCountry(country);
            setPicked({ country });
          }}
          pending={pending}
          signedIn={signedIn}
          storeId={storeId}
        />
      </section>
      <div className="bg-night px-gutter text-soft sticky bottom-0 z-1 mt-6 flex items-center justify-between gap-4 py-3 md:hidden">
        <p className="grid">
          <span className="text-label text-pebble uppercase">
            {m.cart_total()}
          </span>
          <b className="text-[22px]/none font-light tabular-nums">
            {formatPrice(cart.totalAmount, cart.currency)}
          </b>
        </p>
        <CheckoutLink cart={cart} pending={pending}>
          {m.cart_pay()}
        </CheckoutLink>
      </div>
    </>
  );
}

function Pending({ children }: { children?: ReactNode }) {
  return (
    <div className="px-gutter pt-36" data-header="ink">
      {children}
    </div>
  );
}

function Empty() {
  return (
    <section
      aria-labelledby="vide"
      className="px-gutter pt-30 md:pt-36"
      data-header="ink"
    >
      <div className="fog grid gap-8 bg-(image:--spot-cat) px-6 py-14 md:grid-cols-[minmax(0,1fr)_280px] md:items-end md:px-12 md:py-20">
        <div className="grid gap-4">
          <p className="text-label uppercase opacity-80">{m.cart_title()}</p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
            id="vide"
          >
            {m.cart_empty_title()}
          </h1>
          <p className="text-ink/80 max-w-[48ch]">
            {m.cart_empty_description()}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link className={solid} to="/collection">
              {m.cart_empty_shop()}
            </Link>
            <Link className={ghost} to="/#gift-box">
              {m.cart_empty_gifts()}
            </Link>
          </div>
        </div>
        <div className="border-ink/30 grid gap-2 border-t pt-4 text-[13px]">
          <p className="text-label uppercase">{m.cart_assistant_eyebrow()}</p>
          <p>{m.cart_assistant_description()}</p>
          <Link
            className={`${textLink} justify-self-start`}
            to="/account#assistants"
          >
            {m.cart_assistant_manage()}
          </Link>
        </div>
      </div>
    </section>
  );
}
