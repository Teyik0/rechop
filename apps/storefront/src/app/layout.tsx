import "../../public/style.css";
import { defineRootRoute, HeadContent, Scripts } from "@teyik0/furin";

const FONTS =
  "@font-face{font-family:'Hanken Grotesk';src:url(/public/fonts/hanken-grotesk.woff2) format(woff2);font-weight:300 600;font-display:swap}:root{--clouds:url(/public/img/clouds.webp);--grain:url(/public/img/grain.webp)}";

export const route = defineRootRoute()
  .config({ mode: "ssg" })
  .layout(({ children }) => (
    <html lang="fr">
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
      <body>
        <a className="skip" href="#contenu">
          Aller au contenu
        </a>
        <header className="top">
          <p className="bar mono">
            Livraison offerte dès 40&nbsp;€ — Expédié sous 48&nbsp;h
          </p>
          <nav aria-label="Principale" className="nav">
            <a className="logo" href="/" translate="no">
              Spice World
            </a>
            <span className="links mono">
              <a href="/collection">Collection</a>
              <a href="/#coffret">Coffrets</a>
              <a href="/#familles">Familles</a>
              <a className="acct" href="/compte">
                Compte
              </a>
            </span>
          </nav>
        </header>
        <main id="contenu">{children}</main>
        <footer className="foot">
          <p className="logo" translate="no">
            Spice World
          </p>
          <p>Épices d’exception, conditionnées à Paris.</p>
          <p className="mono">© 2026 Spice World</p>
        </footer>
        <Scripts />
      </body>
    </html>
  ));
