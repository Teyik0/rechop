import { apiFetch, apiProxy } from "@rechop/server/client";
import { oauthPages } from "@rechop/server/oauth-pages";
import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { env } from "./lib/env";

const proxy = apiProxy(
  env.API_URL,
  env.PROXY_SECRET,
  env.BEHIND_EDGE === "1",
  apiFetch(env.API_SOCKETS),
);

const app = new Elysia()
  .all("/api/*", proxy)
  .all("/mcp", proxy)
  .all("/.well-known/*", proxy)
  .use(
    oauthPages({
      signin: "/signin",
      twoFactor: "/two-factor",
      consent: "/consent",
      selectOrganization: "/select-organization",
    }),
  )
  .use(await furin({ style: "nextjs" }));

export const port = Number(Bun.env.PORT ?? 5174);
export const idleTimeout = 120;

if (import.meta.main) {
  app.listen(port, () => {
    console.info(`Rechop dashboard : http://localhost:${port}`);
  });
}
export default app;
