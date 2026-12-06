import { apiProxy } from "@spice-world/server/client";
import { oauthPages } from "@spice-world/server/oauth-pages";
import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { env } from "./lib/env";

const proxy = apiProxy(env.API_URL, env.PROXY_SECRET, env.BEHIND_EDGE === "1");

const app = new Elysia()
  .all("/api/*", proxy)
  .all("/shop/mcp", proxy)
  .all("/.well-known/*", proxy)
  .use(oauthPages({ signin: "/connexion", consent: "/autorisation" }))
  .get("/checkout/success", ({ redirect }) => redirect("/commande/confirmee"))
  .get("/checkout/cancel", ({ redirect }) => redirect("/panier"))
  .use(await furin({ style: "nextjs" }));

export const port = Number(Bun.env.PORT ?? 4172);

if (import.meta.main) {
  app.listen(port, (server) => {
    console.info(`Spice World : http://localhost:${server.port}`);
  });
}
export default app;
