import { cors } from "@elysia/cors";
import { platformOrigins } from "@rechop/server/lib/hosts";
import { Elysia } from "elysia";

const STORE_ROUTE = /^\/stores\/(?!(?:host|google)\/)[^/]+\//u;
const PREFLIGHT = {
  "access-control-allow-methods": "GET, POST, PATCH, DELETE",
  "access-control-allow-headers": "Content-Type, Authorization",
  "access-control-max-age": "86400",
};

export const openToAll = (headers: Record<string, unknown>) => {
  Reflect.deleteProperty(headers, "access-control-allow-credentials");
  Reflect.deleteProperty(headers, "vary");
  headers["access-control-allow-origin"] = "*";
};

const isStoreRoute = (request: Request) =>
  STORE_ROUTE.test(new URL(request.url).pathname);

/** Shared CDN copies keep their CORS headers, so they must not depend on the request. */
export const corsPlugin = new Elysia({ normalize: false, name: "cors" })
  .onRequest(({ request, set }) => {
    if (request.method === "OPTIONS" && isStoreRoute(request)) {
      openToAll(set.headers);
      return new Response(null, { status: 204, headers: PREFLIGHT });
    }
  })
  .use(
    cors({
      origin: platformOrigins,
      methods: ["GET", "QUERY", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "X-Version"],
      exposeHeaders: [], // the default mirrors the request header names into shared copies
    }),
  )
  .onRequest(({ request, set }) => {
    if (isStoreRoute(request)) {
      openToAll(set.headers);
    }
  });
