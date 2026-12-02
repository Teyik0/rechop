import { furin } from "@teyik0/furin";
import { Elysia } from "elysia";

import { env } from "./lib/env";

const proxy = ({ request }: { request: Request }) => {
  const { pathname, search } = new URL(request.url);
  const path =
    pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/")
      ? pathname.slice(4)
      : pathname;
  const proxied = new Request(`${env.API_URL}${path}${search}`, request);
  proxied.headers.delete("host");
  return fetch(proxied, { decompress: false, redirect: "manual" });
};

const app = new Elysia()
  .all("/api/*", proxy)
  .all("/mcp", proxy)
  .all("/.well-known/*", proxy)
  .use(await furin({ style: "nextjs" }));

export const port = Number(Bun.env.PORT ?? 5174);

if (import.meta.main) {
  app.listen(port, () => {
    console.info(`Spice World dashboard : http://localhost:${port}`);
  });
}
export default app;
