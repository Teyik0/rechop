import { apiFetch, apiProxy } from "@rechop/server/client";
import { tag } from "@rechop/server/lib/cdn/tags";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { fromProxy } from "@rechop/server/lib/shopper-ip";
import { LANGUAGE_CODES } from "@rechop/server/modules/locales/model";
import { oauthPages } from "@rechop/server/oauth-pages";
import { furin, notFound, revalidateTag } from "@teyik0/furin";
import { Elysia, t } from "elysia";

import { api } from "./lib/api";
import { env } from "./lib/env";
import { shopLocales } from "./lib/locales";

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
  .post(
    "/_internal/revalidate",
    {
      body: t.Object({
        stale: t.Array(t.String()),
        gone: t.Array(t.String()),
      }),
    },
    async ({ body, request, status }) =>
      fromProxy(request, env.PROXY_SECRET)
        ? { purged: await revalidateTag([...body.stale, ...body.gone]) }
        : status(404),
  )
  .use(
    await furin({
      style: "nextjs",
      site: (host) => host.toLowerCase(),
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

if (import.meta.main) {
  app.listen(port, (server) => {
    console.info(`Spice World : http://localhost:${server.port}`);
  });
}
export default app;
