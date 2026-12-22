import "./globals.css";
import { defineRootRoute, HeadContent, Scripts } from "@teyik0/furin";

const FONT =
  "@font-face{font-family:'Hanken Grotesk';src:url(/public/fonts/hanken-grotesk.woff2) format('woff2');font-weight:100 900;font-display:swap}";

export const route = defineRootRoute()
  .config({ mode: "ssg" })
  .layout(({ children, locale }) => (
    <html lang={locale}>
      <head>
        <meta content="#f6ead6" name="theme-color" />
        <link
          as="font"
          crossOrigin=""
          href="/public/fonts/hanken-grotesk.woff2"
          rel="preload"
          type="font/woff2"
        />
        <link href="/public/icon.svg" rel="icon" type="image/svg+xml" />
        <style>{FONT}</style>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ));
