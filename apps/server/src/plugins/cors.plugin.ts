import { cors } from "@elysia/cors";
import { isTrustedOrigin } from "@spice-world/server/lib/hosts";
import { Elysia } from "elysia";

const trusted = new WeakMap<Request, boolean>();

/** Shared CDN copies keep their CORS headers, so they must not depend on the request. */
export const corsPlugin = new Elysia({ normalize: false, name: "cors" })
  .onRequest(async ({ request }) => {
    trusted.set(request, await isTrustedOrigin(request.headers.get("origin")));
  })
  .use(
    cors({
      origin: (request) => trusted.get(request) ?? false,
      methods: ["GET", "QUERY", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Version",
        "X-Cache-Bypass",
      ],
      exposeHeaders: [], // the default mirrors the request header names into shared copies
    }),
  );
