import type { cart as Cart } from "@spice-world/server/modules/carts/model";
import type { languageCode } from "@spice-world/server/modules/locales/model";
import type { appItem } from "@spice-world/server/modules/users/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import type { ReactNode } from "react";
import { useEffect, useState, useTransition } from "react";

import { api } from "../../lib/api";
import {
  CART_CHANGE,
  cartError,
  codeOf,
  countOf,
  guestItems,
  itemKey,
  itemOf,
  keepQuoted,
  saveGuestItems,
  withGuestCart,
  withQuantity,
} from "../../lib/cart";
import { formatPrice, freeShippingAbove } from "../../lib/format";
import { storeLocale } from "../../lib/locale";
import { ghost, solid, textLink } from "../../lib/styles";
import { Line } from "./components/line";
import { CheckoutLink, Summary } from "./components/summary";

export const route = defineRoute("/panier/")
  .config({ mode: "ssr" })
  .loader(async ({ headers }) => {
    const locale = await storeLocale();
    const cookie = { cookie: headers.cookie ?? "" };
    const account = (async () => {
      const [cart, apps] = await Promise.all([
        api.account.cart.get({ headers: cookie, query: { locale } }),
        api.account.apps.get({ headers: cookie }),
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
    return defer({ account, locale });
  })
  .head(() => ({
    meta: [
      { title: "Panier — Spice World" },
      {
        name: "description",
        content: `Votre panier Spice World : livraison offerte au-delà de ${freeShippingAbove}.`,
      },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ account, locale }) => (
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
        resolve={account}
      >
        {(resolved) => <Basket account={resolved} locale={locale} />}
      </Await>
    </div>
  ));

const EMPTY: Cart = {
  lines: [],
  discount: null,
  subtotalAmount: 0,
  discountAmount: 0,
  shippingAmount: 0,
  totalAmount: 0,
  blockedBy: null,
};

function Basket({
  account,
  locale,
}: {
  account: { apps: appItem[]; cart: Cart } | null;
  locale: languageCode;
}) {
  const signedIn = Boolean(account);
  const [cart, setCart] = useState(account?.cart);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  useEffect(() => {
    let latest = 0;
    const syncAccount = () => {
      latest += 1;
      const read = latest;
      start(async () => {
        const { data, error: failure } = await api.account.cart.get({
          query: { locale },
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
          const items = await guestItems();
          if (!items) {
            setError(cartError());
            return;
          }
          if (!items.length) {
            setCart(EMPTY);
            return;
          }
          const { data, error: failure } = await api.cart.quote.post(
            { items },
            { query: { locale } },
          );
          if (failure) {
            setError(cartError());
            return;
          }
          setError(undefined);
          setCart(data);
          if (!keepQuoted(items, data.lines)) {
            setError(cartError());
          }
        }),
      );
    const sync = signedIn ? syncAccount : syncGuest;
    sync();
    window.addEventListener(CART_CHANGE, sync);
    return () => window.removeEventListener(CART_CHANGE, sync);
  }, [locale, signedIn]);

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
      const { error: refused } = await api.account.cart.patch(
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
              {signedIn ? "Votre sélection" : "Panier sur cet appareil"}
            </p>
            <h1
              className="text-[clamp(40px,6vw,72px)]/none flex items-baseline gap-4 font-light tracking-[-0.035em]"
              id="titre"
            >
              Panier
              <span className="text-label tracking-[0.16em] uppercase tabular-nums opacity-80">
                {count} {count > 1 ? "articles" : "article"}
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
                    "un assistant")
                }
                key={line.id ?? itemKey(line)}
                line={line}
                onQuantity={(quantity) => update(line, quantity)}
                pending={pending}
              />
            ))}
          </ul>
          <a className={`${textLink} justify-self-start`} href="/collection">
            Continuer mes achats
          </a>
        </div>
        <Summary
          cart={cart}
          locale={locale}
          pending={pending}
          signedIn={signedIn}
        />
      </section>
      <div className="bg-night px-gutter text-soft sticky bottom-0 z-1 mt-6 flex items-center justify-between gap-4 py-3 md:hidden">
        <p className="grid">
          <span className="text-label text-pebble uppercase">Total</span>
          <b className="text-[22px]/none font-light tabular-nums">
            {formatPrice(cart.totalAmount)}
          </b>
        </p>
        <CheckoutLink cart={cart} pending={pending} signedIn={signedIn}>
          {signedIn ? "Payer" : "Se connecter"}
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
          <p className="text-label uppercase opacity-80">Panier</p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em] text-balance"
            id="vide"
          >
            Rien dans le panier, pour l’instant.
          </h1>
          <p className="text-ink/80 max-w-[48ch]">
            Épices, poivres et mélanges, conditionnés à Paris.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <a className={solid} href="/collection">
              Découvrir la collection
            </a>
            <a className={ghost} href="/#coffret">
              Voir les coffrets
            </a>
          </div>
        </div>
        <div className="border-ink/30 grid gap-2 border-t pt-4 text-[13px]">
          <p className="text-label uppercase">Votre assistant</p>
          <p>
            Connectez Claude ou un autre assistant à votre compte : il pourra
            préparer ce panier pour vous. Vous gardez la main sur le paiement.
          </p>
          <a
            className={`${textLink} justify-self-start`}
            href="/compte#assistants"
          >
            Gérer mes assistants
          </a>
        </div>
      </div>
    </section>
  );
}
