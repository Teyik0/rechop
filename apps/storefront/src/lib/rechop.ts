import "@teyik0/furin/server-only";
import { API_URL, createRechop } from "@rechop/sdk";
import { t } from "elysia";
import { Value } from "typebox/value";

const DEMO_STORE = "01a265b4-8b32-7d58-8af9-d177d867c192";

const storeId =
  Bun.env.RECHOP_STORE_ID ||
  (process.env.NODE_ENV === "production" ? undefined : DEMO_STORE);
if (!storeId) {
  throw new Error(
    "RECHOP_STORE_ID is missing: set the id of your store (list_stores gives it) in .env.local or in your host's variables.",
  );
}

export const env = Value.Parse(
  t.Object({
    RECHOP_STORE_ID: t.String({ format: "uuid" }),
    RECHOP_API_URL: t.String({ format: "uri", pattern: "^https?://[^/]+$" }),
    SITE_URL: t.Optional(
      t.String({ format: "uri", pattern: "^https?://[^/]+$" }),
    ),
  }),
  {
    RECHOP_STORE_ID: storeId,
    RECHOP_API_URL: Bun.env.RECHOP_API_URL || API_URL,
    SITE_URL: Bun.env.SITE_URL || undefined,
  },
);

export const rechop = createRechop({
  storeId: env.RECHOP_STORE_ID,
  apiUrl: env.RECHOP_API_URL,
});
