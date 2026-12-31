import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { LEGAL_PATHS } from "./components/legal-page";
import { LOCALES, SITE_URL } from "./lib/site";

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${LOCALES.flatMap((locale) => ["", ...LEGAL_PATHS].map((path) => `<url><loc>${SITE_URL}/${locale}${path}</loc></url>`)).join("")}</urlset>
`;

const app = new Elysia()
  .get(
    "/sitemap.xml",
    () =>
      new Response(sitemap, {
        headers: { "content-type": "application/xml; charset=utf-8" },
      }),
  )
  .get(
    "/robots.txt",
    () => `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`,
  )
  .use(
    await furin({
      style: "nextjs",
      i18n: {
        locales: LOCALES,
        resolve: () =>
          Promise.resolve({ defaultLocale: "en", locales: LOCALES }),
        origin: SITE_URL,
        tags: ["locales"],
      },
    }),
  );

export const port = Number(Bun.env.PORT ?? 4173);
export const idleTimeout = 120;

if (import.meta.main) {
  app.listen(port, (server) => {
    console.info(`Rechop landing : http://localhost:${server.port}`);
  });
}
export default app;
