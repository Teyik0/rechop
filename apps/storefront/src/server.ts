import { apiFetch, apiProxy } from "@rechop/server/client";
import { tag } from "@rechop/server/lib/cdn/tags";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { LANGUAGE_CODES } from "@rechop/server/modules/locales/model";
import { oauthPages } from "@rechop/server/oauth-pages";
import { revalidateRoute } from "@rechop/server/revalidate";
import { furin, notFound, revalidateTag } from "@teyik0/furin";
import { Elysia } from "elysia";

import { api } from "./lib/api";
import { purgeEdge } from "./lib/edge";
import { env } from "./lib/env";
import { shopLocales } from "./lib/locales";
import { shopSite } from "./lib/site";

const proxy = apiProxy(
  env.API_URL,
  env.PROXY_SECRET,
  env.BEHIND_EDGE === "1",
  apiFetch(env.API_SOCKETS),
);

const app = new Elysia()
  .all("/api/*", proxy)
  .all("/shop/mcp", proxy)
  .all("/.well-known/*", proxy)
  .use(oauthPages({ signin: "/sign-in", consent: "/consent" }))
  .get("/checkout/cancel", ({ redirect }) => redirect("/cart"))
  .use(revalidateRoute(env.PROXY_SECRET, revalidateTag))
  .use(
    await furin({
      style: "nextjs",
      site: shopSite,
      cacheTagPurger: purgeEdge,
      i18n: {
        locales: LANGUAGE_CODES,
        resolve: async ({ site }) => {
          const { data, error } = await api.stores.host({ host: site }).get();
          if (error) {
            if (error.status === 404) {
              notFound();
            }
            throw error;
          }
          return shopLocales(data.locales);
        },
        origin: ({ site }) => originOf(site),
        tags: ({ site }) => [tag.host(site)],
      },
    }),
  );

export const port = Number(Bun.env.PORT ?? 4172);
export const idleTimeout = 120;

if (import.meta.main) {
  app.listen(port, (server) => {
    console.info(`Spice World : http://localhost:${server.port}`);
  });
}
export default app;
