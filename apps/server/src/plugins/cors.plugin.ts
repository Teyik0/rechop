import { cors } from "@elysia/cors";
import { platformOrigins } from "@rechop/server/lib/hosts";
import { isSiteOf, STORE_PATH } from "@rechop/server/lib/hosts/sites";
import { Elysia } from "elysia";

const SITE_PREFLIGHT_SECONDS = "600";

/** Shared CDN copies keep their CORS headers, so they must not depend on the request. */
export const corsPlugin = cors({
  origin: platformOrigins,
  methods: ["GET", "QUERY", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  credentials: true,
  allowedHeaders: ["Content-Type", "Authorization", "X-Version"],
  exposeHeaders: [], // the default mirrors the request header names into shared copies
});

export const siteCorsPlugin = new Elysia({
  name: "site-cors",
  normalize: false,
}).onRequest(async ({ request, set }) => {
  const origin = request.headers.get("origin");
  const storeId = STORE_PATH.exec(new URL(request.url).pathname)?.groups
    ?.storeId;
  if (
    !(origin && storeId) ||
    platformOrigins.includes(origin) ||
    !(await isSiteOf(storeId, origin))
  ) {
    return;
  }
  const headers = {
    "access-control-allow-origin": origin,
    vary: "Origin",
  };
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        "access-control-allow-methods": "GET, QUERY, POST",
        "access-control-allow-headers": "Content-Type",
        "access-control-max-age": SITE_PREFLIGHT_SECONDS,
      },
    });
  }
  Reflect.deleteProperty(set.headers, "access-control-allow-credentials");
  Object.assign(set.headers, headers);
});
