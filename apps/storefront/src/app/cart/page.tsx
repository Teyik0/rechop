import type { CartItem } from "@rechop/sdk";
import { itemKey } from "@rechop/sdk";
import { useQuote } from "@rechop/sdk/react";
import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { defineRoute, notFound } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useState } from "react";

import { useShopper } from "../../components/shopper";
import { api, rechopOf } from "../../lib/api";
import { codeOf, countOf, withGuestCart } from "../../lib/cart";
import { formatPrice } from "../../lib/format";
import { cartError, sentences } from "../../lib/refusals";
import {
  chosenCountry,
  countriesOf,
  COUNTRY_COOKIE,
  rememberCountry,
} from "../../lib/shipping";
import { ghost, solid, textLink } from "../../lib/styles";
import { m } from "../../paraglide/messages";
import { Line } from "./components/line";
import { CheckoutLink, codeOutranked, Summary } from "./components/summary";

export const route = defineRoute("/cart/")
  .config({ mode: "ssr" })
  .loader(async ({ cookie: cookies, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    return {
      countries: countriesOf(store),
      country: chosenCountry(store, cookies[COUNTRY_COOKIE]?.value),
      freeFrom: store.freeShippingFrom,
      storeId: store.id,
    };
  })
  .head(() => ({
    meta: [
      { title: m.cart_meta_title() },
      { name: "description", content: m.cart_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ countries, country, freeFrom, locale, storeId }) => (
    <div className="min-h-svh">
      <LocalCart
        countries={countries}
        freeFrom={freeFrom}
        locale={locale}
        remembered={country}
        storeId={storeId}
      />
    </div>
  ));

interface Shop {
  countries: StoreModel.country[];
  freeFrom: number | null;
  locale: languageCode;
  remembered: StoreModel.country | undefined;
  storeId: string;
}

function LocalCart({ remembered, ...shop }: Shop) {
  const rechop = rechopOf(shop.storeId);
  const { customer } = useShopper();
  const [country, setCountry] = useState(remembered);
  const [error, setError] = useState<string>();
  const [queued, setQueued] = useState(0);
  const { failed, pending, quote } = useQuote(rechop, {
    locale: shop.locale,
    delivery: country ? { country } : {},
    messages: sentences(),
  });
  if (!quote) {
    if (pending) {
      return <Pending />;
    }
    return failed ? (
      <Pending>
        <p className="text-ember text-[13px]" role="alert">
          {failed.message}
        </p>
      </Pending>
    ) : (
      <Empty />
    );
  }
  return (
    <Basket
      {...shop}
      cart={quote}
      error={failed?.message ?? error}
      onCode={async (code) => {
        if (!code) {
          return rechop.cart.setCode(undefined) ? undefined : cartError();
        }
        const { data, error: refused } = await rechop.quote(
          { ...rechop.cart.get(), discountCode: code },
          { locale: shop.locale },
        );
        if (refused) {
          return cartError(codeOf(refused));
        }
        const { discount } = data;
        if (
          discount?.problem &&
          discount.missing === null &&
          !codeOutranked(data)
        ) {
          return cartError("DISCOUNT_NOT_APPLICABLE");
        }
        return rechop.cart.setCode(code) ? undefined : cartError();
      }}
      onCountry={setCountry}
      onQuantity={async (item, quantity) => {
        setQueued((count) => count + 1);
        try {
          await withGuestCart(shop.storeId, async () =>
            setError(
              rechop.cart.setQuantity(item, quantity) ? undefined : cartError(),
            ),
          );
        } finally {
          setQueued((count) => count - 1);
        }
      }}
      pending={pending || queued > 0}
      signedIn={Boolean(customer)}
    />
  );
}

function Basket({
  cart,
  countries,
  error,
  freeFrom,
  onCode,
  onCountry,
  onQuantity,
  pending,
  signedIn,
}: Omit<Shop, "locale" | "remembered"> & {
  cart: Cart;
  error: string | undefined;
  onCode: (code?: string) => Promise<string | undefined>;
  onCountry: (country: StoreModel.country) => void;
  onQuantity: (item: CartItem, quantity: number) => void;
  pending: boolean;
  signedIn: boolean;
}) {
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
              {m.cart_eyebrow_guest()}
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
                currency={cart.currency}
                gift={
                  line.giftOf &&
                  (cart.promotions.find(
                    ({ discountId }) => discountId === line.giftOf,
                  )?.name ??
                    "")
                }
                key={line.item ? itemKey(line.item) : line.giftOf}
                line={line}
                onQuantity={(quantity) => {
                  if (line.item) {
                    onQuantity(line.item, quantity);
                  }
                }}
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
          onCode={onCode}
          onCountry={(country) => {
            rememberCountry(country);
            onCountry(country);
          }}
          pending={pending}
          signedIn={signedIn}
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
      <div className="fog grid gap-4 bg-(image:--spot-cat) px-6 py-14 md:px-12 md:py-20">
        <p className="text-label uppercase opacity-80">{m.cart_title()}</p>
        <h1
          className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
          id="vide"
        >
          {m.cart_empty_title()}
        </h1>
        <p className="text-ink/80 max-w-[48ch]">{m.cart_empty_description()}</p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link className={solid} to="/collection">
            {m.cart_empty_shop()}
          </Link>
          <Link className={ghost} to="/#gift-box">
            {m.cart_empty_gifts()}
          </Link>
        </div>
      </div>
    </section>
  );
}
