import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { LEGAL_PATHS } from "./components/legal-page";
import { DOC_PAGES, docPath } from "./lib/doc-pages";
import { llmsFullTxt, llmsTxt, MARKDOWN_ROUTES } from "./lib/docs";
import { LOCALES, SITE_URL } from "./lib/site";

const pages = [
  ...LOCALES.flatMap((locale) =>
    ["", ...LEGAL_PATHS].map((path) => `/${locale}${path}`),
  ),
  ...DOC_PAGES.map(({ slug }) => docPath(slug)),
];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map((path) => `<url><loc>${SITE_URL}${path}</loc></url>`).join("")}</urlset>
`;
const FRENCH_DOCS = /^\/fr\/docs(?=\/|$)/u;
const markdown = (text: string) =>
  new Response(text, {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
const plain = (text: string) =>
  new Response(text, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

const docs = MARKDOWN_ROUTES.reduce(
  (routes, { path, text }) => routes.get(path, () => markdown(text())),
  new Elysia()
    .get("/llms.txt", () => plain(llmsTxt()))
    .get("/llms-full.txt", () => plain(llmsFullTxt())),
);

const app = new Elysia()
  .onRequest(({ request }) => {
    const url = new URL(request.url);
    if (FRENCH_DOCS.test(url.pathname)) {
      return new Response(null, {
        status: 308,
        headers: {
          location: `${url.pathname.replace(FRENCH_DOCS, "/en/docs")}${url.search}`,
        },
      });
    }
  })
  .use(docs)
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
