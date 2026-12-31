import { Link } from "@teyik0/furin/link";

import type { Content } from "../content/model";
import type { SiteLocale } from "../lib/site";
import { LOCALES, SIGN_IN_URL, SIGN_UP_URL } from "../lib/site";
import { Logo } from "./logo";

export function SiteHeader({
  locale,
  nav,
}: {
  locale: SiteLocale;
  nav: Content["nav"];
}) {
  const other = LOCALES.find((code) => code !== locale) ?? locale;
  const links = [
    { href: "#film", name: nav.film },
    { href: "#product", name: nav.product },
    { href: "#stock", name: nav.stock },
    { href: "#stores", name: nav.stores },
    { href: "#pricing", name: nav.pricing },
  ];
  return (
    <header className="sticky top-3 z-20 mx-3 h-0">
      <a
        className="bg-paper absolute -top-24 left-2 z-1 rounded-full px-5 py-3 font-bold focus:top-1"
        href="#content"
      >
        {nav.skip}
      </a>
      <nav
        aria-label={nav.label}
        className="bg-night text-paper mx-auto flex h-15 max-w-240 items-center gap-1 rounded-full pr-2 pl-3.5 shadow-[0_10px_30px_rgb(31_25_21/0.22)]"
      >
        <Link
          aria-label="Rechop"
          className="mr-auto max-[22rem]:[&_span_span]:hidden"
          to="/"
        >
          <Logo />
        </Link>
        {links.map(({ href, name }) => (
          <a
            className="hover:text-saffron px-3.5 py-2 text-[0.95rem] font-semibold whitespace-nowrap transition-colors max-lg:hidden"
            href={href}
            key={href}
          >
            {name}
          </a>
        ))}
        <a
          className="hover:text-saffron px-3 py-2 text-[0.95rem] font-semibold whitespace-nowrap transition-colors max-sm:hidden"
          href="/en/docs"
        >
          Docs
        </a>
        <Link
          className="hover:text-saffron px-3 py-2 text-[0.95rem] font-semibold uppercase transition-colors max-[24rem]:px-2"
          hrefLang={other}
          lang={other}
          locale={other}
          to="/"
        >
          {other}
        </Link>
        <a
          className="hover:text-saffron px-3 py-2 text-[0.95rem] font-semibold whitespace-nowrap transition-colors max-sm:hidden"
          href={SIGN_IN_URL}
        >
          {nav.signIn}
        </a>
        <a
          className="bg-saffron text-ink ml-1 flex h-11 items-center rounded-full px-5 text-[0.95rem] font-bold whitespace-nowrap transition-colors hover:bg-[#ffca68] max-[24rem]:px-3"
          href={SIGN_UP_URL}
        >
          {nav.signUp}
        </a>
      </nav>
    </header>
  );
}
