import "@teyik0/furin/server-only";
import { t } from "elysia";
import { Value } from "typebox/value";

export const env = Value.Parse(
  t.Refine(
    t.Object({
      API_URL: t.String({ format: "uri", pattern: "[^/]$" }),
      API_SOCKETS: t.Optional(t.Array(t.String({ pattern: "^\\S+$" }))),
      PROXY_SECRET: t.Optional(t.String({ minLength: 32 })),
      BEHIND_EDGE: t.Optional(t.Literal("1")),
      GOOGLE_MAPS_KEY: t.Optional(t.String({ minLength: 1 })),
      EDGE_PURGE_TOKEN: t.Optional(t.String({ minLength: 1 })),
      EDGE_ZONE_ID: t.Optional(t.String({ minLength: 1 })),
    }),
    ({ API_SOCKETS, EDGE_PURGE_TOKEN, EDGE_ZONE_ID, PROXY_SECRET }) =>
      (!API_SOCKETS || Boolean(PROXY_SECRET)) &&
      Boolean(EDGE_PURGE_TOKEN) === Boolean(EDGE_ZONE_ID),
    () =>
      "PROXY_SECRET is required with API_SOCKETS, EDGE_PURGE_TOKEN and EDGE_ZONE_ID go together",
  ),
  {
    API_URL: process.env.API_URL,
    API_SOCKETS: process.env.API_SOCKETS?.split(","),
    PROXY_SECRET: process.env.PROXY_SECRET,
    BEHIND_EDGE: process.env.BEHIND_EDGE,
    GOOGLE_MAPS_KEY: process.env.GOOGLE_MAPS_KEY || undefined,
    EDGE_PURGE_TOKEN: process.env.EDGE_PURGE_TOKEN || undefined,
    EDGE_ZONE_ID: process.env.EDGE_ZONE_ID || undefined,
  },
);
