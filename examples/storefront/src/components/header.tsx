import { Link, useLocation } from "@tanstack/react-router";

import { countOf, useCart } from "../lib/cart";
import { languageName } from "../lib/format";
import { useShop } from "../lib/shop";
import { defaultLocale } from "../lib/store";

export function Header() {
  const { locale, prefix, store, texts } = useShop();
  const { items } = useCart();
  const count = countOf(items);
  return (
    <header className="border-line bg-card border-b">
      <a
        className="bg-ink text-paper sr-only px-3 py-2 focus:not-sr-only focus:absolute"
        href="#main"
      >
        {texts.skip}
      </a>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 sm:px-8">
        <Link
          className="font-display mr-auto text-2xl"
          params={{ locale: prefix }}
          to="/{-$locale}"
        >
          {store.name}
        </Link>
        <nav aria-label={texts.products} className="flex items-center gap-5">
          <Link params={{ locale: prefix }} to="/{-$locale}">
            {texts.products}
          </Link>
          <Link
            aria-label={texts.cartCount(count)}
            className="button-ghost min-h-10"
            params={{ locale: prefix }}
            to="/{-$locale}/cart"
          >
            {texts.cart}
            <span className="bg-ink text-paper rounded-full px-2 text-sm tabular-nums">
              {count}
            </span>
          </Link>
          {store.locales.length > 1 ? <Languages current={locale} /> : null}
        </nav>
      </div>
    </header>
  );
}

function Languages({ current }: { current: string }) {
  const { store, texts } = useShop();
  const { pathname, searchStr } = useLocation();
  const fallback = defaultLocale(store);
  const page =
    current === fallback ? pathname : pathname.slice(current.length + 1) || "/";
  const hrefOf = (code: string) => {
    if (code === fallback) {
      return `${page}${searchStr}`;
    }
    return `/${code}${page === "/" ? "" : page}${searchStr}`;
  };
  return (
    <ul aria-label={texts.language} className="flex gap-2 text-sm">
      {store.locales.map(({ code }) => (
        <li key={code}>
          <a
            aria-current={code === current ? "true" : undefined}
            className="aria-[current]:font-semibold aria-[current]:underline"
            href={hrefOf(code)}
            hrefLang={code}
            lang={code}
          >
            {languageName(code)}
          </a>
        </li>
      ))}
    </ul>
  );
}
