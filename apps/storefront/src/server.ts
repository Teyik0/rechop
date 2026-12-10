import { apiProxy } from "@spice-world/server/client";
import { LANGUAGE_CODES } from "@spice-world/server/modules/locales/model";
import { oauthPages } from "@spice-world/server/oauth-pages";
import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { api } from "./lib/api";
import { env } from "./lib/env";
import { shopLocales } from "./lib/locales";

const proxy = apiProxy(env.API_URL, env.PROXY_SECRET, env.BEHIND_EDGE === "1");

const app = new Elysia()
  .all("/api/*", proxy)
  .all("/shop/mcp", proxy)
  .all("/.well-known/*", proxy)
  .use(oauthPages({ signin: "/sign-in", consent: "/consent" }))
  .get("/checkout/cancel", ({ redirect }) => redirect("/cart"))
  .use(
    await furin({
      style: "nextjs",
      sync: { remote: "/api/_furin/sync" },
      i18n: {
        locales: LANGUAGE_CODES,
        resolve: async () => {
          const { data, error } = await api.locales.get();
          if (error) {
            throw error;
          }
          return shopLocales(data);
        },
        tags: ["locales"],
      },
    }),
  );

export const port = Number(Bun.env.PORT ?? 4172);

if (import.meta.main) {
  app.listen(port, (server) => {
    console.info(`Spice World : http://localhost:${server.port}`);
  });
}
export default app;
