import { apiProxy } from "@spice-world/server/client";
import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { env } from "./lib/env";

const proxy = apiProxy(env.API_URL, env.PROXY_SECRET, env.BEHIND_EDGE === "1");

const app = new Elysia()
  .all("/api/*", proxy)
  .all("/mcp", proxy)
  .all("/.well-known/*", proxy)
  .get("/oauth/signin", ({ request, redirect }) =>
    redirect(`/signin${new URL(request.url).search}`),
  )
  .get("/oauth/consent", ({ request, redirect }) =>
    redirect(`/consent${new URL(request.url).search}`),
  )
  .use(await furin({ style: "nextjs" }));

export const port = Number(Bun.env.PORT ?? 5174);

if (import.meta.main) {
  app.listen(port, () => {
    console.info(`Spice World dashboard : http://localhost:${port}`);
  });
}
export default app;
