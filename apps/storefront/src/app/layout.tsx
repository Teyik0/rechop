import "./globals.css";
import { defineRootRoute, HeadContent, Scripts } from "@teyik0/furin";

import { CartLink } from "../components/cart-link";
import { freeShippingAbove } from "../lib/format";

export const route = defineRootRoute()
  .config({ mode: "ssg" })
  .layout(({ children }) => (
    <html
      className="scroll-smooth scheme-light motion-reduce:scroll-auto"
      lang="fr"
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
        <style>{FONTS}</style>
        <HeadContent />
      </head>
      <body className="group/body bg-fog text-ink text-[15px]/[1.6] antialiased">
        <a
          className="left-gutter bg-ink text-soft absolute -top-25 z-2 px-3.5 py-2.5 focus:top-2"
          href="#contenu"
        >
          Aller au contenu
        </a>
        <header className="text-soft group-has-[[data-header=ink]]/body:text-ink absolute inset-x-0 top-0 z-1">
          <p className="bg-night px-gutter text-label text-pebble py-2 text-center uppercase">
            Livraison offerte au-delà de {freeShippingAbove} — Expédié sous
            48&nbsp;h
          </p>
          <nav
            aria-label="Principale"
            className="px-gutter flex items-center justify-between gap-6 py-5"
          >
            <a className={logo} href="/" translate="no">
              Spice World
            </a>
            <span className="text-label flex gap-7 uppercase">
              {LINKS.map(([href, label]) => (
                <a
                  className={`${navLink} ${href === "/compte" ? "" : "max-sm:hidden"}`}
                  href={href}
                  key={href}
                >
                  {label}
                </a>
              ))}
              <CartLink className={navLink} />
            </span>
          </nav>
        </header>
        <main id="contenu">{children}</main>
        <footer className="bg-night px-gutter text-ash mt-24 grid gap-2 py-10">
          <p className={`${logo} text-bone`} translate="no">
            Spice World
          </p>
          <p>Épices d’exception, conditionnées à Paris.</p>
          <p className="text-label uppercase">© 2026 Spice World</p>
        </footer>
        <Scripts />
      </body>
    </html>
  ));

const FONTS =
  "@font-face{font-family:'Hanken Grotesk';src:url(/public/fonts/hanken-grotesk.woff2) format(woff2);font-weight:300 600;font-display:swap}:root{--clouds:url(/public/img/clouds.webp);--grain:url(/public/img/grain.webp)}";

const LINKS = [
  ["/collection", "Collection"],
  ["/#coffret", "Coffrets"],
  ["/#familles", "Familles"],
  ["/compte", "Compte"],
] as const;

const navLink = "py-2 underline-offset-4 hover:underline";

const logo = "font-medium text-xl/none tracking-[-0.02em]";
