import { cors } from "@elysia/cors";
import { isTrustedOrigin, wasTrusted } from "@spice-world/server/lib/hosts";
import { Elysia } from "elysia";

/** Shared CDN copies keep their CORS headers, so they must not depend on the request. */
export const corsPlugin = new Elysia({ normalize: false, name: "cors" })
  .onRequest(async ({ request }) => {
    await isTrustedOrigin(request.headers.get("origin"));
  })
  .use(
    cors({
      origin: (request) => wasTrusted(request.headers.get("origin")),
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
