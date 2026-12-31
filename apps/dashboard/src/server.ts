import { apiFetch, apiProxy } from "@rechop/server/client";
import { oauthPages } from "@rechop/server/oauth-pages";
import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { env } from "./lib/env";
import { withOrganization } from "./lib/organization-request";
import { baseLocale, locales } from "./paraglide/runtime";

const proxy = apiProxy(
  env.API_URL,
  env.PROXY_SECRET,
  env.BEHIND_EDGE === "1",
  apiFetch(env.API_SOCKETS),
);

const relay = (path: string) =>
  new Elysia().get(path, proxy).head(path, proxy).all(path, proxy);

const app = new Elysia()
  .wrap(withOrganization)
  .use(relay("/api/*"))
  .use(relay("/mcp"))
  .use(relay("/.well-known/*"))
  .use(
    oauthPages({
      signin: "/signin",
      twoFactor: "/two-factor",
      consent: "/consent",
      selectOrganization: "/select-organization",
    }),
  )
  .use(
    await furin({
      style: "nextjs",
      i18n: {
        locales,
        resolve: () => Promise.resolve({ defaultLocale: baseLocale, locales }),
        origin: env.DASHBOARD_URL,
        tags: ["ui-languages"],
      },
    }),
  );

export const port = Number(Bun.env.PORT ?? 5174);
export const idleTimeout = 120;

if (import.meta.main) {
  app.listen(port, () => {
    console.info(`Rechop dashboard : http://localhost:${port}`);
  });
}
export default app;
